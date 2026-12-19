import { Prisma, type LedgerEntry as LedgerEntryModel, type MerchantCustomer as MerchantCustomerModel } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { MAX_PAISE, type LedgerEntry as LedgerEntryContract } from '@udaan/shared';
import { audit } from '../../lib/audit';
import { assertKhataAccess, authOf } from '../../lib/auth';
import { prisma, type Tx } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';
import { withTxRetry } from '../../lib/tx';
import { balanceDelta, reversalAdjustment } from './balance';

type EntryWithKhata = LedgerEntryModel & {
  reversedBy: { id: string } | null;
  merchantCustomer: MerchantCustomerModel & {
    customer: { id: string; userId: string | null; name: string; phone: string };
    merchant: { id: string; userId: string; shopName: string; user: { phone: string } };
  };
};

function toEntry(entry: LedgerEntryModel): LedgerEntryContract {
  return {
    id: entry.id,
    merchantCustomerId: entry.merchantCustomerId,
    clientTxnId: entry.clientTxnId,
    type: entry.type,
    amountPaise: entry.amountPaise,
    direction: entry.direction,
    status: entry.status,
    customerAck: entry.customerAck,
    source: entry.source,
    transcript: entry.transcript,
    reversesEntryId: entry.reversesEntryId,
    createdAt: entry.createdAt.toISOString(),
    confirmedAt: entry.confirmedAt?.toISOString() ?? null,
  };
}

const entryInclude = {
  reversedBy: { select: { id: true } },
  merchantCustomer: {
    include: {
      customer: { select: { id: true, userId: true, name: true, phone: true } },
      merchant: { select: { id: true, userId: true, shopName: true, user: { select: { phone: true } } } },
    },
  },
} satisfies Prisma.LedgerEntryInclude;

async function getLockedEntry(tx: Tx, entryId: string) {
  const reference = await tx.ledgerEntry.findUnique({ where: { id: entryId }, select: { merchantCustomerId: true } });
  if (!reference) throw new AppError('NOT_FOUND', 'Ledger entry not found');
  await tx.$queryRaw`SELECT "id" FROM "MerchantCustomer" WHERE "id" = ${reference.merchantCustomerId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "LedgerEntry" WHERE "id" = ${entryId} FOR UPDATE`;
  return tx.ledgerEntry.findUnique({ where: { id: entryId }, include: entryInclude });
}

function requireMerchantKhata(entry: EntryWithKhata, userId: string) {
  if (entry.merchantCustomer.merchant.userId !== userId) throw new AppError('FORBIDDEN', 'This khata belongs to another merchant');
}

async function changeBalance(tx: Tx, khataId: string, delta: number, negativeBalanceMessage?: string) {
  if (delta === 0) {
    const row = await tx.merchantCustomer.findUnique({ where: { id: khataId }, select: { outstandingPaise: true } });
    if (!row) throw new AppError('NOT_FOUND', 'Khata not found');
    return row.outstandingPaise;
  }
  const where = {
    id: khataId,
    outstandingPaise: delta < 0
      ? { gte: -delta }
      : { lte: MAX_PAISE - delta },
  };
  const updated = await tx.merchantCustomer.updateMany({
    where,
    data: { outstandingPaise: { increment: delta }, version: { increment: 1 } },
  });
  if (updated.count !== 1) {
    if (delta < 0) {
      throw new AppError('OVERPAYMENT', negativeBalanceMessage ?? 'This change would make the khata balance negative');
    }
    throw new AppError('CONFLICT', 'Khata balance exceeds the supported range');
  }
  const khata = await tx.merchantCustomer.findUniqueOrThrow({ where: { id: khataId }, select: { outstandingPaise: true } });
  return khata.outstandingPaise;
}

const routes: FastifyPluginAsync = async (app) => {
  route(app, contract('POST', '/v1/ledger/entries', true), async ({ req, body }, tx) => {
    const auth = authOf(req);
    if (!auth.merchantId) throw new AppError('FORBIDDEN', 'Merchant profile not found');
    const khata = await tx.merchantCustomer.findFirst({
      where: { id: body.merchantCustomerId, merchantId: auth.merchantId },
      select: { id: true },
    });
    if (!khata) throw new AppError('NOT_FOUND', 'Khata not found');

    const data = {
      merchantCustomerId: khata.id,
      clientTxnId: body.clientTxnId,
      type: body.type,
      amountPaise: body.amountPaise,
      direction: body.type === 'ADJUSTMENT' ? body.direction! : null,
      status: 'PENDING_CONFIRMATION' as const,
      customerAck: 'PENDING' as const,
      source: body.source,
      transcript: body.transcript ?? null,
      createdByUserId: auth.userId,
    };
    const created = await tx.ledgerEntry.createMany({
      data,
      skipDuplicates: true,
    });
    const entry = await tx.ledgerEntry.findUniqueOrThrow({
      where: { merchantCustomerId_clientTxnId: { merchantCustomerId: khata.id, clientTxnId: body.clientTxnId } },
    });
    const matches = entry.type === data.type && entry.amountPaise === data.amountPaise &&
      entry.direction === data.direction && entry.source === data.source && entry.transcript === data.transcript;
    if (!matches) throw new AppError('CONFLICT', 'clientTxnId was already used for a different ledger entry');
    if (created.count === 1) {
      await audit(tx, 'LEDGER_DRAFT_CREATED', { type: 'LedgerEntry', id: entry.id }, {
        merchantCustomerId: khata.id, entryType: entry.type, amountPaise: entry.amountPaise,
      }, req);
    }
    return toEntry(entry);
  }, {
    authorize: async ({ req, body }) => {
      const auth = authOf(req);
      await assertKhataAccess(auth, body.merchantCustomerId);
    },
  });

  route(app, contract('POST', '/v1/ledger/entries/:id/confirm'), async ({ req, params }) =>
    withTxRetry(async (tx) => {
      const entry = await getLockedEntry(tx, params!.id);
      if (!entry) throw new AppError('NOT_FOUND', 'Ledger entry not found');
      requireMerchantKhata(entry, authOf(req).userId);
      if (entry.status === 'CONFIRMED') {
        const khata = await tx.merchantCustomer.findUniqueOrThrow({
          where: { id: entry.merchantCustomerId }, select: { outstandingPaise: true },
        });
        return { entry: toEntry(entry), outstandingPaise: khata.outstandingPaise };
      }
      if (entry.status !== 'PENDING_CONFIRMATION') {
        throw new AppError('INVALID_STATE_TRANSITION', `Cannot confirm an entry in ${entry.status} state`);
      }
      const changed = await tx.ledgerEntry.updateMany({
        where: { id: entry.id, status: 'PENDING_CONFIRMATION' },
        data: { status: 'CONFIRMED', confirmedAt: new Date() },
      });
      if (changed.count !== 1) throw new AppError('INVALID_STATE_TRANSITION', 'Entry was already confirmed');
      const balance = await changeBalance(tx, entry.merchantCustomerId, balanceDelta(entry));
      const confirmed = await tx.ledgerEntry.findUniqueOrThrow({ where: { id: entry.id } });
      await audit(tx, 'LEDGER_ENTRY_CONFIRMED', { type: 'LedgerEntry', id: entry.id }, {
        merchantCustomerId: entry.merchantCustomerId, amountPaise: entry.amountPaise,
      }, req);
      return { entry: toEntry(confirmed), outstandingPaise: balance };
    }),
  );

  route(app, contract('POST', '/v1/ledger/entries/:id/reverse', true), async ({ req, params, body }, tx) => {
    const auth = authOf(req);
    const entry = await getLockedEntry(tx, params!.id);
    if (!entry) throw new AppError('NOT_FOUND', 'Ledger entry not found');
    requireMerchantKhata(entry, auth.userId);
    if (entry.status !== 'CONFIRMED') {
      throw new AppError('INVALID_STATE_TRANSITION', 'Only confirmed entries can be reversed');
    }
    if (entry.reversedBy) throw new AppError('CONFLICT', 'Entry has already been reversed');

    const adjustment = reversalAdjustment(entry);
    const reverseDelta = -balanceDelta(entry);
    const balance = await changeBalance(
      tx,
      entry.merchantCustomerId,
      reverseDelta,
      entry.type === 'UDHAAR'
        ? 'Reverse repayments against this udhaar first; otherwise they would become an advance'
        : undefined,
    );
    const now = new Date();
    const updated = await tx.ledgerEntry.updateMany({
      where: { id: entry.id, status: 'CONFIRMED', reversedBy: null },
      data: { status: 'REVERSED' },
    });
    if (updated.count !== 1) throw new AppError('CONFLICT', 'Entry was reversed by another request');
    let counter: LedgerEntryModel;
    try {
      counter = await tx.ledgerEntry.create({
        data: {
          merchantCustomerId: entry.merchantCustomerId,
          clientTxnId: body!.clientTxnId,
          type: 'ADJUSTMENT',
          amountPaise: adjustment.amountPaise,
          direction: adjustment.direction,
          status: 'CONFIRMED',
          customerAck: 'PENDING',
          source: 'MANUAL',
          transcript: null,
          reversesEntryId: entry.id,
          createdByUserId: auth.userId,
          confirmedAt: now,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('CONFLICT', 'clientTxnId is already used for another ledger entry');
      }
      throw error;
    }
    await audit(tx, 'LEDGER_ENTRY_REVERSED', { type: 'LedgerEntry', id: entry.id }, {
      counterEntryId: counter.id, reason: body!.reason, amountPaise: entry.amountPaise,
    }, req);
    return { reversed: toEntry({ ...entry, status: 'REVERSED' }), counterEntry: toEntry(counter), outstandingPaise: balance };
  }, {
    authorize: async ({ req, params }) => {
      const entry = await prisma.ledgerEntry.findUnique({
        where: { id: params!.id },
        select: { merchantCustomerId: true },
      });
      if (!entry) throw new AppError('NOT_FOUND', 'Ledger entry not found');
      await assertKhataAccess(authOf(req), entry.merchantCustomerId);
    },
  });

  route(app, contract('POST', '/v1/ledger/entries/:id/ack'), async ({ req, params, body }) =>
    withTxRetry(async (tx) => {
      const entry = await getLockedEntry(tx, params!.id);
      if (!entry) throw new AppError('NOT_FOUND', 'Ledger entry not found');
      const auth = authOf(req);
      if (auth.role !== 'CUSTOMER' || entry.merchantCustomer.customer.userId !== auth.userId) {
        throw new AppError('FORBIDDEN', 'This entry belongs to another customer');
      }
      if (entry.status !== 'CONFIRMED') throw new AppError('INVALID_STATE_TRANSITION', 'Only confirmed entries can be acknowledged');
      if (entry.customerAck !== 'PENDING' && entry.customerAck !== body.ack) {
        throw new AppError('INVALID_STATE_TRANSITION', 'An acknowledged entry cannot be changed');
      }
      if (entry.customerAck === 'PENDING') {
        await tx.ledgerEntry.updateMany({
          where: { id: entry.id, customerAck: 'PENDING', status: 'CONFIRMED' },
          data: { customerAck: body.ack },
        });
        await tx.notification.create({
          data: {
            userId: entry.merchantCustomer.merchant.userId,
            phone: entry.merchantCustomer.merchant.user.phone,
            channel: 'SMS',
            template: body.ack === 'DISPUTED' ? 'LEDGER_ENTRY_DISPUTED' : 'LEDGER_ENTRY_ACKNOWLEDGED',
            payload: {
              entryId: entry.id,
              merchantCustomerId: entry.merchantCustomerId,
              ack: body.ack,
              ...(body.reason ? { reason: body.reason } : {}),
            },
          },
        });
        await audit(tx, body.ack === 'DISPUTED' ? 'LEDGER_ENTRY_DISPUTED' : 'LEDGER_ENTRY_ACKNOWLEDGED',
          { type: 'LedgerEntry', id: entry.id }, { ack: body.ack, ...(body.reason ? { reason: body.reason } : {}) }, req);
      }
      const updated = await tx.ledgerEntry.findUniqueOrThrow({ where: { id: entry.id } });
      return toEntry(updated);
    }),
  );

  route(app, contract('GET', '/v1/ledger/khata/:merchantCustomerId'), async ({ req, params, query }) => {
    const auth = authOf(req);
    await assertKhataAccess(auth, params!.merchantCustomerId);
    const visibleEntryWhere = {
      merchantCustomerId: params!.merchantCustomerId,
      ...(auth.role === 'CUSTOMER' ? { status: { not: 'PENDING_CONFIRMATION' as const } } : {}),
    };
    if (query!.cursor) {
      const cursor = await prisma.ledgerEntry.findFirst({
        where: { ...visibleEntryWhere, id: query!.cursor },
        select: { id: true },
      });
      if (!cursor) throw new AppError('VALIDATION_FAILED', 'Entry cursor is not visible in this khata');
    }
    const khata = await prisma.merchantCustomer.findUnique({
      where: { id: params!.merchantCustomerId },
      include: {
        customer: { select: { name: true, phone: true } },
        entries: {
          where: visibleEntryWhere,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...(query!.cursor ? { cursor: { id: query!.cursor }, skip: 1 } : {}),
          take: query!.limit + 1,
          include: { allocationsAsRepayment: { select: { udhaarEntryId: true, amountPaise: true } } },
        },
      },
    });
    if (!khata) throw new AppError('NOT_FOUND', 'Khata not found');
    const hasMore = khata.entries.length > query!.limit;
    const entries = khata.entries.slice(0, query!.limit).map((entry) => ({
      ...toEntry(entry),
      allocations: entry.allocationsAsRepayment.map(({ udhaarEntryId, amountPaise }) => ({ udhaarEntryId, amountPaise })),
    }));
    const latestEntry = await prisma.ledgerEntry.findFirst({
      where: visibleEntryWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true },
    });
    return {
      khata: {
        id: khata.id,
        merchantId: khata.merchantId,
        customerId: khata.customerId,
        displayName: khata.displayName,
        customerName: khata.customer.name,
        customerPhone: khata.customer.phone,
        outstandingPaise: khata.outstandingPaise,
        lastEntryAt: latestEntry?.createdAt.toISOString() ?? null,
      },
      shopName: (await prisma.merchant.findUniqueOrThrow({
        where: { id: khata.merchantId }, select: { shopName: true },
      })).shopName,
      entries,
      nextCursor: hasMore ? entries.at(-1)!.id : null,
    };
  });

  route(app, contract('GET', '/v1/ledger/my-khatas'), async ({ req }) => {
    const auth = authOf(req);
    if (!auth.customerId) throw new AppError('FORBIDDEN', 'Customer profile not found');
    const khatas = await prisma.merchantCustomer.findMany({
      where: { customerId: auth.customerId },
      orderBy: { id: 'asc' },
      include: {
        merchant: { select: { shopName: true } },
        entries: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { createdAt: true },
        },
        _count: { select: { entries: { where: { status: 'CONFIRMED', customerAck: 'PENDING' } } } },
      },
    });
    return khatas.map((khata) => ({
      merchantCustomerId: khata.id,
      merchantId: khata.merchantId,
      shopName: khata.merchant.shopName,
      outstandingPaise: khata.outstandingPaise,
      lastEntryAt: khata.entries[0]?.createdAt.toISOString() ?? null,
      pendingAckCount: khata._count.entries,
    }));
  });
};

export default routes;
