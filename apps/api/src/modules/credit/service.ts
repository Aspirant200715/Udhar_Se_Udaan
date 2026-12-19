import { createHash } from 'node:crypto';
import type { CreditOffer as OfferRow, PostpaidAccount as AccountRow } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { OfferStatus, type CreditOffer, type KFS, type PostpaidAccount } from '@udaan/shared';
import { audit } from '../../lib/audit';
import type { Tx } from '../../lib/db';
import { withTxRetry } from '../../lib/tx';

// Owner: @Aspirant200715 · Issue #12
// Offers carry an immutable Key Fact Statement. Approval (lender), acceptance (customer) and
// activation (account) stay separate records.

export const OFFER_TTL_DAYS = 7;
export const KFS_TEMPLATE_VERSION = 'kfs-v1';
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_INTERVAL_MS = 60_000;
const EXPIRY_BATCH = 500;

/** Pilot terms. The version is derived from the terms, so any change to them is a new version. */
export function buildKfs(limitPaise: number): KFS {
  const terms = {
    lender: 'Demo lending partner (simulated)',
    limitPaise,
    interestFreeDays: 30,
    annualRatePct: '0.00',
    lateFeePaise: 5_000,
    processingFeePaise: 0,
    grievanceContact: 'grievance@udaan.example',
  };
  const digest = createHash('sha256').update(JSON.stringify(terms)).digest('hex').slice(0, 12);
  return { ...terms, version: `${KFS_TEMPLATE_VERSION}-${digest}` };
}

/**
 * Called inside the lender assessment's transaction, which holds the Customer row lock (the same lock
 * offer acceptance takes), when the decision is APPROVED. A customer who
 * already has an account gets no new offer (one account per customer). Open offers are superseded
 * so only the newest terms can be accepted. Returns the new offer id, or null.
 */
export async function createOfferForAssessment(
  tx: Tx,
  assessment: { id: string; customerId: string; limitPaise: number },
  req: FastifyRequest,
  now = new Date(),
): Promise<string | null> {
  const account = await tx.postpaidAccount.findUnique({ where: { customerId: assessment.customerId }, select: { id: true } });
  if (account) return null;

  const open = await tx.creditOffer.findMany({
    where: { customerId: assessment.customerId, status: OfferStatus.OFFERED },
    select: { id: true },
  });
  if (open.length) {
    const ids = open.map((o) => o.id);
    const superseded = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "CreditOffer" SET "status" = 'EXPIRED', "version" = "version" + 1
      WHERE "id" = ANY(${ids}::text[]) AND "status" = 'OFFERED' RETURNING "id"`;
    for (const { id } of superseded) {
      await audit(tx, 'CREDIT_OFFER_EXPIRED', { type: 'CreditOffer', id }, { reason: 'SUPERSEDED' }, req);
    }
  }

  const kfs = buildKfs(assessment.limitPaise);
  const offer = await tx.creditOffer.create({
    data: {
      customerId: assessment.customerId,
      lenderAssessmentId: assessment.id,
      limitPaise: assessment.limitPaise,
      kfs,
      kfsVersion: kfs.version,
      expiresAt: new Date(now.getTime() + OFFER_TTL_DAYS * DAY_MS),
    },
  });
  await audit(tx, 'CREDIT_OFFER_CREATED', { type: 'CreditOffer', id: offer.id }, {
    lenderAssessmentId: assessment.id, limitPaise: offer.limitPaise, kfsVersion: offer.kfsVersion,
  }, req);
  return offer.id;
}

/** Marks OFFERED offers past expiresAt as EXPIRED, with an audit row each. Returns how many changed. */
export async function expireOffers(now = new Date()): Promise<number> {
  return withTxRetry(async (tx) => {
    const expired = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "CreditOffer" SET "status" = 'EXPIRED', "version" = "version" + 1
      WHERE "id" IN (
        SELECT "id" FROM "CreditOffer" WHERE "status" = 'OFFERED' AND "expiresAt" <= ${now}
        ORDER BY "expiresAt" LIMIT ${EXPIRY_BATCH} FOR UPDATE SKIP LOCKED
      )
      RETURNING "id"`;
    for (const { id } of expired) {
      await audit(tx, 'CREDIT_OFFER_EXPIRED', { type: 'CreditOffer', id }, { reason: 'TIME' });
    }
    return expired.length;
  });
}

export function startOfferExpiry(onError: (error: unknown) => void) {
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    pending ??= expireOffers()
      .then(() => undefined, onError)
      .finally(() => { pending = undefined; });
  }, EXPIRY_INTERVAL_MS);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await pending;
  };
}

/** The job runs every minute; reads must not show an offer as open after its expiresAt. */
export function effectiveOfferStatus(offer: Pick<OfferRow, 'status' | 'expiresAt'>, now: Date): OfferStatus {
  return offer.status === OfferStatus.OFFERED && offer.expiresAt <= now ? OfferStatus.EXPIRED : offer.status;
}

export function toOffer(row: OfferRow, now = new Date()): CreditOffer {
  return {
    id: row.id,
    customerId: row.customerId,
    lenderAssessmentId: row.lenderAssessmentId,
    status: effectiveOfferStatus(row, now),
    limitPaise: row.limitPaise,
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    kfs: row.kfs as KFS,
  };
}

export function toAccount(row: AccountRow, dueDate: Date | null): PostpaidAccount {
  return {
    id: row.id,
    customerId: row.customerId,
    status: row.status,
    limitPaise: row.limitPaise,
    availablePaise: row.availablePaise,
    outstandingPaise: row.outstandingPaise,
    dueDate: dueDate?.toISOString() ?? null,
  };
}

/**
 * Repayments clear the oldest purchases first; the bill is due `interestFreeDays` after the oldest
 * purchase that is not fully repaid. Nothing outstanding → no due date.
 */
export function computeDueDate(
  purchases: Array<{ amountPaise: number; createdAt: Date }>,
  repaidPaise: number,
  interestFreeDays: number,
): Date | null {
  let credit = repaidPaise;
  for (const purchase of [...purchases].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (credit >= purchase.amountPaise) {
      credit -= purchase.amountPaise;
      continue;
    }
    return new Date(purchase.createdAt.getTime() + interestFreeDays * DAY_MS);
  }
  return null;
}

/** The account as the API shows it, with its due date. Pass the transaction when inside one. */
export async function accountView(client: Pick<Tx, 'postpaidAccount'>, accountId: string): Promise<PostpaidAccount> {
  const account = await client.postpaidAccount.findUniqueOrThrow({
    where: { id: accountId },
    include: {
      offer: { select: { kfs: true } },
      payments: { where: { status: { in: ['AUTHORIZED', 'SETTLED'] } }, select: { amountPaise: true, createdAt: true } },
      repayments: { select: { amountPaise: true } },
    },
  });
  const repaid = account.repayments.reduce((sum, r) => sum + r.amountPaise, 0);
  const dueDate = account.outstandingPaise > 0
    ? computeDueDate(account.payments, repaid, (account.offer.kfs as KFS).interestFreeDays)
    : null;
  return toAccount(account, dueDate);
}
