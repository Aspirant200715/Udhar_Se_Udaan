import { Prisma, type PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEMO_CUSTOMER_PHONE,
  DEMO_MERCHANT_PHONE,
  DEMO_PROFILES,
  seedDemoData,
  type SeedSummary,
} from '../../prisma/seed-data';
import { createTestPrisma, hasDatabase } from './test-db';

const TIMEOUT = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

describe.skipIf(!hasDatabase)('demo seed', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seededKhataIds(merchantId: string): Promise<string[]> {
    const khatas = await prisma.merchantCustomer.findMany({
      where: { merchantId, customer: { phone: { in: DEMO_PROFILES.map((profile) => profile.phone) } } },
      select: { id: true },
    });
    return khatas.map((khata) => khata.id);
  }

  async function seedAndCount(): Promise<{
    summary: SeedSummary;
    entries: number;
    allocations: number;
    khataIds: string[];
  }> {
    const summary = await seedDemoData(prisma);
    const khataIds = await seededKhataIds(summary.merchantId);
    const entries = await prisma.ledgerEntry.count({
      where: {
        merchantCustomerId: { in: khataIds },
        clientTxnId: { startsWith: 'seed-' },
      },
    });
    const allocations = await prisma.repaymentAllocation.count({
      where: { repayment: { merchantCustomerId: { in: khataIds }, clientTxnId: { startsWith: 'seed-' } } },
    });
    return { summary, entries, allocations, khataIds };
  }

  it(
    'seeds 1 merchant, 12 customers and ~90 days of varied khata idempotently',
    async () => {
      const first = await seedAndCount();
      const second = await seedAndCount();

      expect(second.summary).toEqual(first.summary);
      expect(second.entries).toBe(first.entries);
      expect(second.allocations).toBe(first.allocations);
      expect(second.khataIds.sort()).toEqual(first.khataIds.sort());

      const { summary, khataIds } = first;
      expect(khataIds).toHaveLength(12);
      expect(summary.customerCount).toBe(12);
      expect(DEMO_PROFILES).toHaveLength(12);
      expect(summary.entryCount).toBeGreaterThan(150);
      expect(summary.repaymentCount).toBeGreaterThan(50);
      expect(first.entries).toBe(summary.entryCount);
      expect(first.allocations).toBe(summary.allocationCount);

      // Variety needed by the khata UI (#10) and customer app (#14): two disputes,
      // one unconfirmed draft, and one reversed pair (REVERSED original + linked ADJUSTMENT counter).
      expect(summary.disputedCount).toBe(2);
      expect(summary.draftCount).toBe(1);
      expect(summary.reversedCount).toBe(1);
      expect(summary.adjustmentCount).toBe(1);

      const merchant = await prisma.merchant.findUniqueOrThrow({
        where: { id: summary.merchantId },
        include: { user: true },
      });
      expect(merchant.shopName).toBe('Shree Ganesh Kirana');
      expect(merchant.city).toBe('Tumakuru');
      expect(merchant.user.phone).toBe(DEMO_MERCHANT_PHONE);
      expect(merchant.user.role).toBe('MERCHANT');

      const seededCustomers = await prisma.customer.findMany({
        where: { phone: { in: DEMO_PROFILES.map((profile) => profile.phone) } },
      });
      expect(seededCustomers).toHaveLength(12);

      // Sunita is the demo customer with an app login and a live ₹340 tab.
      const sunita = await prisma.customer.findUniqueOrThrow({
        where: { phone: DEMO_CUSTOMER_PHONE },
        include: { user: true, merchants: { where: { merchantId: summary.merchantId } } },
      });
      expect(sunita.name).toBe('Sunita Devi');
      expect(sunita.id).toBe(summary.demoCustomer.customerId);
      expect(sunita.user?.role).toBe('CUSTOMER');
      expect(sunita.user?.phone).toBe(DEMO_CUSTOMER_PHONE);
      expect(sunita.merchants[0]?.outstandingPaise).toBe(34_000);

      // History spans about 90 days.
      const allEntries = await prisma.ledgerEntry.findMany({
        where: { merchantCustomerId: { in: khataIds } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      });
      const oldest = allEntries[0]!.createdAt.getTime();
      const newest = allEntries[allEntries.length - 1]!.createdAt.getTime();
      expect((newest - oldest) / DAY_MS).toBeGreaterThanOrEqual(80);

      const profileByKey = new Map(DEMO_PROFILES.map((profile) => [profile.key, profile]));
      const khataFor = async (key: string) => {
        const profile = profileByKey.get(key)!;
        const customer = await prisma.customer.findUniqueOrThrow({ where: { phone: profile.phone } });
        return prisma.merchantCustomer.findUniqueOrThrow({
          where: { merchantId_customerId: { merchantId: summary.merchantId, customerId: customer.id } },
          include: {
            entries: {
              include: { allocationsAsRepayment: { include: { udhaar: true } } },
            },
          },
        });
      };

      // Good payer (Sunita): every repayment lands within a few days of the udhaar it pays.
      const sunitaKhata = await khataFor('sunita');
      const sunitaRepayments = sunitaKhata.entries.filter((entry) => entry.type === 'REPAYMENT');
      expect(sunitaRepayments.length).toBeGreaterThan(10);
      const sunitaDelays = sunitaRepayments.flatMap((repayment) =>
        repayment.allocationsAsRepayment.map(
          (allocation) => (repayment.createdAt.getTime() - allocation.udhaar.createdAt.getTime()) / DAY_MS,
        ),
      );
      expect(Math.max(...sunitaDelays)).toBeLessThanOrEqual(4);

      // Late payer (Nagaraj): pays late, with partial payments in between.
      const nagarajKhata = await khataFor('nagaraj');
      const nagarajRepayments = nagarajKhata.entries.filter((entry) => entry.type === 'REPAYMENT');
      expect(nagarajRepayments.length).toBeGreaterThan(0);
      const nagarajDelays = nagarajRepayments.flatMap((repayment) =>
        repayment.allocationsAsRepayment.map(
          (allocation) => (repayment.createdAt.getTime() - allocation.udhaar.createdAt.getTime()) / DAY_MS,
        ),
      );
      expect(Math.max(...nagarajDelays)).toBeGreaterThanOrEqual(25);

      // Thin file (Savita): joined days ago with a single udhaar and no repayment yet.
      const savitaKhata = await khataFor('savita');
      expect(savitaKhata.entries.length).toBeLessThanOrEqual(3);
      expect(savitaKhata.entries.some((entry) => entry.type === 'REPAYMENT')).toBe(false);

      // Pending draft: unconfirmed, never counts toward the tab and has no allocations.
      const draft = await prisma.ledgerEntry.findFirstOrThrow({
        where: { merchantCustomerId: { in: khataIds }, status: 'PENDING_CONFIRMATION' },
        include: { allocationsAsRepayment: true, allocationsAsUdhaar: true },
      });
      expect(draft.type).toBe('UDHAAR');
      expect(draft.customerAck).toBe('PENDING');
      expect(draft.confirmedAt).toBeNull();
      expect(draft.allocationsAsRepayment).toHaveLength(0);
      expect(draft.allocationsAsUdhaar).toHaveLength(0);

      // Disputes: one IOU the customer disputes and one repayment the customer disputes.
      const disputed = await prisma.ledgerEntry.findMany({
        where: { merchantCustomerId: { in: khataIds }, customerAck: 'DISPUTED' },
        orderBy: { type: 'asc' },
      });
      expect(disputed.map((entry) => entry.type)).toEqual(['UDHAAR', 'REPAYMENT']);
      expect(disputed.every((entry) => entry.status === 'CONFIRMED')).toBe(true);

      // Reversed pair: REVERSED original linked to a CONFIRMED DECREASE adjustment that cancels it.
      const reversedOriginal = await prisma.ledgerEntry.findFirstOrThrow({
        where: { merchantCustomerId: { in: khataIds }, status: 'REVERSED' },
        include: { reversedBy: true },
      });
      const counter = reversedOriginal.reversedBy;
      expect(counter).not.toBeNull();
      expect(counter?.type).toBe('ADJUSTMENT');
      expect(counter?.direction).toBe('DECREASE');
      expect(counter?.status).toBe('CONFIRMED');
      expect(counter?.amountPaise).toBe(reversedOriginal.amountPaise);
      expect(counter?.reversesEntryId).toBe(reversedOriginal.id);

      const reversedKhata = await prisma.merchantCustomer.findUniqueOrThrow({
        where: { id: reversedOriginal.merchantCustomerId },
      });
      const pairEffect = reversedKhata.outstandingPaise;
      // Cached balance must not include a phantom udhaar from the reversed pair: recompute
      // excluding both rows and verify the cached value is unchanged.
      const postedWithoutPair = await prisma.ledgerEntry.findMany({
        where: {
          merchantCustomerId: reversedKhata.id,
          status: { in: ['CONFIRMED', 'REVERSED'] },
          id: { notIn: [reversedOriginal.id, counter!.id] },
        },
        select: { type: true, amountPaise: true, direction: true },
      });
      const expectedWithoutPair = postedWithoutPair.reduce((sum, entry) => {
        if (entry.type === 'UDHAAR') return sum + entry.amountPaise;
        if (entry.type === 'REPAYMENT') return sum - entry.amountPaise;
        return entry.direction === 'INCREASE' ? sum + entry.amountPaise : sum - entry.amountPaise;
      }, 0);
      expect(pairEffect).toBe(expectedWithoutPair);
    },
    TIMEOUT,
  );

  it(
    'seeded cached balances equal balances recomputed from ledger rows',
    async () => {
      const summary = await seedDemoData(prisma);
      const khataIds = await seededKhataIds(summary.merchantId);
      expect(khataIds).toHaveLength(12);

      // Balance semantics: PENDING and DISCARDED never count; REVERSED originals stay in the sum and their
      // linked ADJUSTMENT counter cancels them; ADJUSTMENT sign comes from direction.
      const balances = await prisma.$queryRaw<
        Array<{ id: string; cachedPaise: number; recomputedPaise: number }>
      >`
        SELECT mc."id" AS "id",
               mc."outstandingPaise" AS "cachedPaise",
               CAST(COALESCE(SUM(
                 CASE WHEN le."status" IN ('CONFIRMED', 'REVERSED') THEN
                   CASE le."type"
                     WHEN 'UDHAAR' THEN le."amountPaise"
                     WHEN 'REPAYMENT' THEN -le."amountPaise"
                     WHEN 'ADJUSTMENT' THEN
                       CASE le."direction"
                         WHEN 'INCREASE' THEN le."amountPaise"
                         WHEN 'DECREASE' THEN -le."amountPaise"
                         ELSE 0
                       END
                     ELSE 0
                   END
                 ELSE 0 END
               ), 0) AS INTEGER) AS "recomputedPaise"
        FROM "MerchantCustomer" mc
        LEFT JOIN "LedgerEntry" le ON le."merchantCustomerId" = mc."id"
        WHERE mc."id" IN (${Prisma.join(khataIds)})
        GROUP BY mc."id", mc."outstandingPaise"
        ORDER BY mc."id"
      `;

      expect(balances).toHaveLength(12);
      for (const row of balances) {
        expect(row.cachedPaise, `khata ${row.id}`).toBe(row.recomputedPaise);
      }
      expect(balances.some((row) => row.recomputedPaise === 34_000)).toBe(true);
      expect(new Set(balances.map((row) => row.recomputedPaise)).size).toBeGreaterThan(6);

      // Every seeded repayment is fully allocated, and no udhaar is over-allocated.
      const badRepayments = await prisma.$queryRaw<
        Array<{ id: string; amountPaise: number; allocatedPaise: number }>
      >`
        SELECT r."id", r."amountPaise",
               CAST(COALESCE(SUM(a."amountPaise"), 0) AS INTEGER) AS "allocatedPaise"
        FROM "LedgerEntry" r
        LEFT JOIN "RepaymentAllocation" a ON a."repaymentEntryId" = r."id"
        WHERE r."merchantCustomerId" IN (${Prisma.join(khataIds)})
          AND r."type" = 'REPAYMENT' AND r."status" = 'CONFIRMED'
        GROUP BY r."id", r."amountPaise"
        HAVING COALESCE(SUM(a."amountPaise"), 0) <> r."amountPaise"
      `;
      expect(badRepayments).toEqual([]);

      const overAllocatedUdhaars = await prisma.$queryRaw<
        Array<{ id: string; amountPaise: number; allocatedPaise: number }>
      >`
        SELECT u."id", u."amountPaise",
               CAST(COALESCE(SUM(a."amountPaise"), 0) AS INTEGER) AS "allocatedPaise"
        FROM "LedgerEntry" u
        LEFT JOIN "RepaymentAllocation" a ON a."udhaarEntryId" = u."id"
        WHERE u."merchantCustomerId" IN (${Prisma.join(khataIds)})
          AND u."type" = 'UDHAAR'
        GROUP BY u."id", u."amountPaise"
        HAVING COALESCE(SUM(a."amountPaise"), 0) > u."amountPaise"
      `;
      expect(overAllocatedUdhaars).toEqual([]);
    },
    TIMEOUT,
  );
});
