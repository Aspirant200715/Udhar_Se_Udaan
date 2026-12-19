import { Prisma, type MerchantSettlement as SettlementRow, type PaymentAttempt as PaymentRow } from '@prisma/client';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { canTransition, type MerchantSettlement, type PaymentAttempt, type PaymentStatus } from '@udaan/shared';
import { audit } from '../../lib/audit';
import { authOf } from '../../lib/auth';
import { prisma, type Tx } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';
import { withTxRetry } from '../../lib/tx';
import { accountView, allocateRepayments, purchaseHistory } from '../credit/service';

// Owner: @Aspirant200715 · Issue #13
// QR purchase on the Postpaid line, payment state machine, simulated settlement, Postpaid repayment.
// Balances: outstanding = AUTHORIZED + SETTLED − repayments; available = limit − outstanding.
// Every balance change is one conditional UPDATE on PostpaidAccount; never read-then-write.

type PaymentWithMerchant = PaymentRow & { merchant: { shopName: string } };
const withMerchant = { merchant: { select: { shopName: true } } } as const;

const routes: FastifyPluginAsync = async (app) => {
  route(app, contract('POST', '/v1/payments', true), async ({ req, body }, tx) => {
    const customerId = customerIdOf(req);
    const account = await tx.postpaidAccount.findUnique({ where: { customerId }, select: { id: true } });
    if (!account) throw new AppError('NOT_FOUND', 'No Postpaid account yet');
    const merchant = await tx.merchant.findUnique({ where: { qrCode: body.merchantQr.trim() }, select: { id: true } });
    if (!merchant) throw new AppError('NOT_FOUND', 'This QR code does not belong to a shop on Udaan');
    // Serializes this account's purchases, so a retry with the same clientTxnId always sees the first one.
    await lockAccount(tx, account.id);

    // Same clientTxnId under a new idempotency key (key expired or lost): the payment already exists.
    const previous = await tx.paymentAttempt.findUnique({
      where: { accountId_clientTxnId: { accountId: account.id, clientTxnId: body.clientTxnId } },
      include: withMerchant,
    });
    if (previous) {
      if (previous.merchantId !== merchant.id || previous.amountPaise !== body.amountPaise) {
        throw new AppError('VALIDATION_FAILED', 'This clientTxnId was already used for a different payment');
      }
      return toPayment(previous);
    }

    const created = await tx.paymentAttempt.create({
      data: { accountId: account.id, merchantId: merchant.id, clientTxnId: body.clientTxnId, amountPaise: body.amountPaise },
    }).catch((error: unknown) => {
      if (isDuplicateTxn(error)) throw new AppError('REQUEST_IN_PROGRESS', 'This payment is already being processed. Retry with the same clientTxnId to get its result.');
      throw error;
    });
    const reserved = await tx.$executeRaw`
      UPDATE "PostpaidAccount"
      SET "availablePaise" = "availablePaise" - ${body.amountPaise},
          "outstandingPaise" = "outstandingPaise" + ${body.amountPaise},
          "version" = "version" + 1, "updatedAt" = now()
      WHERE "id" = ${account.id} AND "status" = 'ACTIVE' AND "availablePaise" >= ${body.amountPaise}`;

    let payment: PaymentWithMerchant;
    if (reserved === 1) {
      ({ payment } = await transition(tx, created.id, 'CREATED', 'AUTHORIZED'));
      await audit(tx, 'PAYMENT_AUTHORIZED', { type: 'PaymentAttempt', id: payment.id }, {
        merchantId: merchant.id, amountPaise: payment.amountPaise,
      }, req);
    } else {
      // Decided after the UPDATE so a suspension that committed first is reported as such.
      const { status } = await tx.postpaidAccount.findUniqueOrThrow({ where: { id: account.id }, select: { status: true } });
      const failureReason = status === 'ACTIVE' ? 'INSUFFICIENT_CREDIT' : 'ACCOUNT_NOT_ACTIVE';
      ({ payment } = await transition(tx, created.id, 'CREATED', 'FAILED', { failureReason }));
      await audit(tx, 'PAYMENT_FAILED', { type: 'PaymentAttempt', id: payment.id }, {
        merchantId: merchant.id, amountPaise: payment.amountPaise, failureReason,
      }, req);
    }
    return toPayment(payment);
  });

  // The customer confirms the verified shop name before paying; authorization checks the QR again.
  route(app, contract('GET', '/v1/payments/payee'), async ({ query }) => {
    const merchant = await prisma.merchant.findUnique({ where: { qrCode: query!.qr }, select: { id: true, shopName: true } });
    if (!merchant) throw new AppError('NOT_FOUND', 'This QR code does not belong to a shop on Udaan');
    return { merchantId: merchant.id, shopName: merchant.shopName };
  });

  route(app, contract('GET', '/v1/payments/:id'), async ({ req, params }) => {
    const auth = authOf(req);
    const payment = await prisma.paymentAttempt.findUnique({
      where: { id: params!.id },
      include: { ...withMerchant, settlement: true, account: { select: { customerId: true } } },
    });
    const visible = payment && (
      (auth.customerId !== null && payment.account.customerId === auth.customerId) ||
      (auth.merchantId !== null && payment.merchantId === auth.merchantId)
    );
    // Someone else's payment looks the same as a missing one, so ids can't be probed.
    if (!payment || !visible) throw new AppError('NOT_FOUND', 'Payment not found');
    return { payment: toPayment(payment), settlement: payment.settlement ? toSettlement(payment.settlement) : null };
  });

  route(app, contract('POST', '/v1/payments/:id/settle'), async ({ req, params }) =>
    withTxRetry(async (tx) => {
      const payment = await tx.paymentAttempt.findUnique({ where: { id: params!.id }, include: { settlement: true } });
      if (!payment) throw new AppError('NOT_FOUND', 'Payment not found');
      // Duplicate callback: the settlement already exists, return it unchanged.
      if (payment.settlement) return toSettlement(payment.settlement);
      const { changed } = await transition(tx, payment.id, 'AUTHORIZED', 'SETTLED');
      if (!changed) {
        // A concurrent callback settled it after our read; its settlement row is committed.
        return toSettlement(await tx.merchantSettlement.findUniqueOrThrow({ where: { paymentAttemptId: payment.id } }));
      }
      const settlement = await tx.merchantSettlement.create({
        data: {
          paymentAttemptId: payment.id, merchantId: payment.merchantId, amountPaise: payment.amountPaise,
          status: 'SETTLED', settledAt: new Date(),
        },
      });
      await audit(tx, 'PAYMENT_SETTLED', { type: 'PaymentAttempt', id: payment.id }, {
        settlementId: settlement.id, merchantId: payment.merchantId, amountPaise: payment.amountPaise,
      }, req);
      return toSettlement(settlement);
    }),
  );

  route(app, contract('POST', '/v1/payments/:id/reverse'), async ({ req, params }) =>
    withTxRetry(async (tx) => {
      const found = await tx.paymentAttempt.findUnique({ where: { id: params!.id }, select: { accountId: true } });
      if (!found) throw new AppError('NOT_FOUND', 'Payment not found');
      // Account first (same order as purchase and repayment), so the repaid check below can't go stale.
      await lockAccount(tx, found.accountId);
      const payment = await tx.paymentAttempt.findUniqueOrThrow({ where: { id: params!.id }, include: withMerchant });
      if (payment.status === 'REVERSED') return toPayment(payment);
      if (payment.status === 'AUTHORIZED') {
        // Same oldest-first rule as billing: any repaid part makes this a refund, which the pilot doesn't do.
        const { purchases, repaidPaise } = await purchaseHistory(tx, payment.accountId);
        const repaid = allocateRepayments(purchases, repaidPaise).find((p) => p.id === payment.id)?.repaidPaise ?? 0;
        if (repaid > 0) {
          throw new AppError('INVALID_STATE_TRANSITION', 'This purchase is already (partly) repaid; it needs a refund, not a reversal');
        }
      }
      const { payment: reversed, changed } = await transition(tx, payment.id, 'AUTHORIZED', 'REVERSED');
      // A concurrent reverse already released the credit; releasing again would double it.
      if (!changed) return toPayment(reversed);
      const released = await tx.$executeRaw`
        UPDATE "PostpaidAccount"
        SET "availablePaise" = "availablePaise" + ${payment.amountPaise},
            "outstandingPaise" = "outstandingPaise" - ${payment.amountPaise},
            "version" = "version" + 1, "updatedAt" = now()
        WHERE "id" = ${payment.accountId} AND "outstandingPaise" >= ${payment.amountPaise}`;
      // Unreachable while the repaid check holds; kept as the guard on the balance itself.
      if (released !== 1) throw new AppError('INTERNAL', 'Postpaid balance is lower than an unpaid purchase');
      await audit(tx, 'PAYMENT_REVERSED', { type: 'PaymentAttempt', id: payment.id }, {
        merchantId: payment.merchantId, amountPaise: payment.amountPaise,
      }, req);
      return toPayment(reversed);
    }),
  );

  route(app, contract('GET', '/v1/merchants/me/payments'), async ({ req, query }) => {
    const merchantId = authOf(req).merchantId;
    if (!merchantId) throw new AppError('FORBIDDEN', 'Merchant profile not found');
    const where = { merchantId };
    if (query!.cursor) {
      const cursor = await prisma.paymentAttempt.findFirst({ where: { ...where, id: query!.cursor }, select: { id: true } });
      if (!cursor) throw new AppError('VALIDATION_FAILED', 'Payment cursor is not valid for this shop');
    }
    const rows = await prisma.paymentAttempt.findMany({
      where,
      include: { ...withMerchant, settlement: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(query!.cursor ? { cursor: { id: query!.cursor }, skip: 1 } : {}),
      take: query!.limit + 1,
    });
    const hasMore = rows.length > query!.limit;
    const items = rows.slice(0, query!.limit).map((row) => ({
      payment: toPayment(row),
      settlement: row.settlement ? toSettlement(row.settlement) : null,
    }));
    return { items, nextCursor: hasMore ? items.at(-1)!.payment.id : null };
  });

  route(app, contract('GET', '/v1/credit/account/history'), async ({ req }) => {
    const account = await prisma.postpaidAccount.findUnique({ where: { customerId: customerIdOf(req) }, select: { id: true } });
    if (!account) throw new AppError('NOT_FOUND', 'No Postpaid account yet');
    const newest = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    const [payments, repayments] = await Promise.all([
      prisma.paymentAttempt.findMany({ where: { accountId: account.id }, include: withMerchant, orderBy: newest, take: 50 }),
      prisma.postpaidRepayment.findMany({ where: { accountId: account.id }, orderBy: newest, take: 50 }),
    ]);
    return { payments: payments.map(toPayment), repayments: repayments.map(toRepayment) };
  });

  route(app, contract('POST', '/v1/credit/account/repayments', true), async ({ req, body }, tx) => {
    const customerId = customerIdOf(req);
    const account = await tx.postpaidAccount.findUnique({ where: { customerId }, select: { id: true } });
    if (!account) throw new AppError('NOT_FOUND', 'No Postpaid account yet');
    // Lock before the clientTxnId lookup: a parallel retry waits, then finds the committed repayment
    // instead of seeing the reduced balance and answering OVERPAYMENT.
    await lockAccount(tx, account.id);

    const previous = await tx.postpaidRepayment.findUnique({
      where: { accountId_clientTxnId: { accountId: account.id, clientTxnId: body.clientTxnId } },
    });
    if (previous) {
      if (previous.amountPaise !== body.amountPaise) {
        throw new AppError('VALIDATION_FAILED', 'This clientTxnId was already used for a different repayment');
      }
      return { repayment: toRepayment(previous), account: await accountView(tx, account.id) };
    }

    const applied = await tx.$executeRaw`
      UPDATE "PostpaidAccount"
      SET "outstandingPaise" = "outstandingPaise" - ${body.amountPaise},
          "availablePaise" = "availablePaise" + ${body.amountPaise},
          "version" = "version" + 1, "updatedAt" = now()
      WHERE "id" = ${account.id} AND "outstandingPaise" >= ${body.amountPaise}`;
    if (applied !== 1) throw new AppError('OVERPAYMENT', 'This is more than you owe on Postpaid');
    const repayment = await tx.postpaidRepayment.create({
      data: { accountId: account.id, clientTxnId: body.clientTxnId, amountPaise: body.amountPaise },
    }).catch((error: unknown) => {
      // Rolls back the balance change above; the retry finds the committed repayment.
      if (isDuplicateTxn(error)) throw new AppError('REQUEST_IN_PROGRESS', 'This repayment is already being processed. Retry with the same clientTxnId to get its result.');
      throw error;
    });
    await audit(tx, 'POSTPAID_REPAID', { type: 'PostpaidAccount', id: account.id }, {
      repaymentId: repayment.id, amountPaise: repayment.amountPaise,
    }, req);
    return { repayment: toRepayment(repayment), account: await accountView(tx, account.id) };
  });
};

/**
 * Moves a payment between states, guarded by the shared state machine and `WHERE status = from`.
 * `changed` is false when a concurrent request already moved it to `to` (callers treat that as a
 * no-op); any other current state is INVALID_STATE_TRANSITION.
 */
async function transition(
  tx: Tx,
  id: string,
  from: PaymentStatus,
  to: PaymentStatus,
  data: { failureReason?: string } = {},
): Promise<{ payment: PaymentWithMerchant; changed: boolean }> {
  if (!canTransition(from, to)) throw new AppError('INTERNAL', `Payment transition ${from} → ${to} is not allowed`);
  const result = await tx.paymentAttempt.updateMany({ where: { id, status: from }, data: { status: to, ...data } });
  const payment = await tx.paymentAttempt.findUniqueOrThrow({ where: { id }, include: withMerchant });
  if (result.count !== 1 && payment.status !== to) {
    throw new AppError('INVALID_STATE_TRANSITION', `Cannot move a ${payment.status.toLowerCase()} payment to ${to.toLowerCase()}`);
  }
  return { payment, changed: result.count === 1 };
}

/** A concurrent request with the same clientTxnId won the unique constraint; the client should reconcile. */
function isDuplicateTxn(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function lockAccount(tx: Tx, accountId: string) {
  await tx.$queryRaw`SELECT "id" FROM "PostpaidAccount" WHERE "id" = ${accountId} FOR UPDATE`;
}

function customerIdOf(req: FastifyRequest): string {
  const { customerId } = authOf(req);
  if (!customerId) throw new AppError('FORBIDDEN', 'Customer profile not found');
  return customerId;
}

function toPayment(row: PaymentWithMerchant): PaymentAttempt {
  return {
    id: row.id,
    accountId: row.accountId,
    merchantId: row.merchantId,
    merchantShopName: row.merchant.shopName,
    clientTxnId: row.clientTxnId,
    amountPaise: row.amountPaise,
    status: row.status,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toSettlement(row: SettlementRow): MerchantSettlement {
  return {
    id: row.id,
    paymentAttemptId: row.paymentAttemptId,
    merchantId: row.merchantId,
    amountPaise: row.amountPaise,
    status: row.status,
    settledAt: row.settledAt?.toISOString() ?? null,
  };
}

function toRepayment(row: { id: string; accountId: string; clientTxnId: string; amountPaise: number; createdAt: Date }) {
  return { id: row.id, accountId: row.accountId, clientTxnId: row.clientTxnId, amountPaise: row.amountPaise, createdAt: row.createdAt.toISOString() };
}

export default routes;
