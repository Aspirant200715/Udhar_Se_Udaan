import type { PrismaClient } from '@prisma/client';
import { formatINR } from '@udaan/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export const DEMO_MERCHANT_PHONE = '+919900000001';
export const DEMO_CUSTOMER_PHONE = '+919900000002';

type Behaviour = 'good' | 'late' | 'thin';

type SeedProfile = {
  key: string;
  name: string;
  displayName: string;
  phone: string;
  behaviour: Behaviour;
  /** How far back the historical khata starts. */
  historyDays: number;
  /** Roughly one udhaar every N days. */
  cadenceDays: number;
  amountMinPaise: number;
  amountMaxPaise: number;
  payDelayMinDays: number;
  payDelayMaxDays: number;
  /** Probability that a scheduled repayment is only partial (0..1). */
  partialChance: number;
  /** Fraction of the open tab paid when a repayment is partial. */
  partialFraction: number;
  /** Recent udhaar left open so every profile shows a live balance. */
  openTail: { daysAgo: number; amountPaise: number }[];
  hasLogin?: boolean;
};

/**
 * 12 demo customers for Shree Ganesh Kirana covering the three behaviours the
 * scoring model must tell apart: good payers, late/partial payers and thin files.
 * All amounts are integer paise, rounded to ₹10.
 */
export const DEMO_PROFILES: readonly SeedProfile[] = [
  {
    key: 'sunita',
    name: 'Sunita Devi',
    displayName: 'Sunita didi',
    phone: DEMO_CUSTOMER_PHONE,
    behaviour: 'good',
    historyDays: 90,
    cadenceDays: 6,
    amountMinPaise: 10_000,
    amountMaxPaise: 48_000,
    payDelayMinDays: 1,
    payDelayMaxDays: 3,
    partialChance: 0,
    partialFraction: 1,
    openTail: [{ daysAgo: 3, amountPaise: 34_000 }],
    hasLogin: true,
  },
  {
    key: 'ramesh',
    name: 'Ramesh Kumar',
    displayName: 'Ramesh',
    phone: '+919900000003',
    behaviour: 'good',
    historyDays: 90,
    cadenceDays: 5,
    amountMinPaise: 8_000,
    amountMaxPaise: 35_000,
    payDelayMinDays: 1,
    payDelayMaxDays: 4,
    partialChance: 0,
    partialFraction: 1,
    openTail: [{ daysAgo: 2, amountPaise: 19_500 }],
  },
  {
    key: 'lakshmi',
    name: 'Lakshmi Bai',
    displayName: 'Lakshmi amma',
    phone: '+919900000004',
    behaviour: 'good',
    historyDays: 90,
    cadenceDays: 10,
    amountMinPaise: 40_000,
    amountMaxPaise: 90_000,
    payDelayMinDays: 2,
    payDelayMaxDays: 6,
    partialChance: 0,
    partialFraction: 1,
    openTail: [{ daysAgo: 4, amountPaise: 65_000 }],
  },
  {
    key: 'kavita',
    name: 'Kavita Sharma',
    displayName: 'Kavita ji',
    phone: '+919900000005',
    behaviour: 'good',
    historyDays: 75,
    cadenceDays: 7,
    amountMinPaise: 15_000,
    amountMaxPaise: 60_000,
    payDelayMinDays: 2,
    payDelayMaxDays: 5,
    partialChance: 0.1,
    partialFraction: 0.7,
    openTail: [{ daysAgo: 1, amountPaise: 42_000 }],
  },
  {
    key: 'deepa',
    name: 'Deepa Rao',
    displayName: 'Deepa',
    phone: '+919900000006',
    behaviour: 'good',
    historyDays: 60,
    cadenceDays: 8,
    amountMinPaise: 12_000,
    amountMaxPaise: 50_000,
    payDelayMinDays: 2,
    payDelayMaxDays: 6,
    partialChance: 0.2,
    partialFraction: 0.6,
    openTail: [{ daysAgo: 2, amountPaise: 27_000 }],
  },
  {
    key: 'suresh',
    name: 'Suresh Gowda',
    displayName: 'Suresh',
    phone: '+919900000007',
    behaviour: 'late',
    historyDays: 90,
    cadenceDays: 7,
    amountMinPaise: 15_000,
    amountMaxPaise: 50_000,
    payDelayMinDays: 18,
    payDelayMaxDays: 32,
    partialChance: 0.35,
    partialFraction: 0.6,
    openTail: [{ daysAgo: 5, amountPaise: 38_000 }],
  },
  {
    key: 'anitha',
    name: 'Anitha Reddy',
    displayName: 'Anitha',
    phone: '+919900000008',
    behaviour: 'late',
    historyDays: 85,
    cadenceDays: 8,
    amountMinPaise: 10_000,
    amountMaxPaise: 45_000,
    payDelayMinDays: 22,
    payDelayMaxDays: 40,
    partialChance: 0.5,
    partialFraction: 0.5,
    openTail: [{ daysAgo: 6, amountPaise: 31_000 }],
  },
  {
    key: 'manjunath',
    name: 'Manjunath N',
    displayName: 'Manjunath',
    phone: '+919900000009',
    behaviour: 'late',
    historyDays: 70,
    cadenceDays: 6,
    amountMinPaise: 10_000,
    amountMaxPaise: 40_000,
    payDelayMinDays: 14,
    payDelayMaxDays: 26,
    partialChance: 0.3,
    partialFraction: 0.65,
    openTail: [{ daysAgo: 3, amountPaise: 22_000 }],
  },
  {
    key: 'nagaraj',
    name: 'Nagaraj H',
    displayName: 'Nagaraj',
    phone: '+919900000010',
    behaviour: 'late',
    historyDays: 90,
    cadenceDays: 9,
    amountMinPaise: 20_000,
    amountMaxPaise: 70_000,
    payDelayMinDays: 28,
    payDelayMaxDays: 50,
    partialChance: 0.55,
    partialFraction: 0.55,
    openTail: [{ daysAgo: 7, amountPaise: 56_000 }],
  },
  {
    key: 'rajesh',
    name: 'Rajesh Patel',
    displayName: 'Rajesh bhai',
    phone: '+919900000011',
    behaviour: 'thin',
    historyDays: 16,
    cadenceDays: 8,
    amountMinPaise: 9_000,
    amountMaxPaise: 25_000,
    payDelayMinDays: 2,
    payDelayMaxDays: 4,
    partialChance: 0,
    partialFraction: 1,
    openTail: [{ daysAgo: 4, amountPaise: 18_000 }],
  },
  {
    key: 'savita',
    name: 'Savita Devi',
    displayName: 'Savita didi',
    phone: '+919900000012',
    behaviour: 'thin',
    historyDays: 4,
    cadenceDays: 10,
    amountMinPaise: 8_000,
    amountMaxPaise: 20_000,
    payDelayMinDays: 2,
    payDelayMaxDays: 3,
    partialChance: 0,
    partialFraction: 1,
    openTail: [{ daysAgo: 2, amountPaise: 12_000 }],
  },
  {
    key: 'imran',
    name: 'Imran Khan',
    displayName: 'Imran',
    phone: '+919900000013',
    behaviour: 'thin',
    historyDays: 20,
    cadenceDays: 9,
    amountMinPaise: 6_000,
    amountMaxPaise: 20_000,
    payDelayMinDays: 2,
    payDelayMaxDays: 5,
    partialChance: 0,
    partialFraction: 1,
    openTail: [{ daysAgo: 3, amountPaise: 9_500 }],
  },
];

export type SeedSummary = {
  merchantId: string;
  merchantName: string;
  merchantPhone: string;
  customerCount: number;
  entryCount: number;
  repaymentCount: number;
  allocationCount: number;
  demoCustomer: { customerId: string; userId: string; phone: string; name: string };
};

type PlannedAllocation = { udhaarTxnId: string; amountPaise: number };

type PlannedEntry = {
  clientTxnId: string;
  type: 'UDHAAR' | 'REPAYMENT';
  amountPaise: number;
  createdAt: Date;
  source: 'VOICE' | 'MANUAL';
  transcript: string;
  allocations: PlannedAllocation[];
};

type RawEvent =
  | { kind: 'UDHAAR'; daysAgo: number; amountPaise: number; tie: number }
  | { kind: 'REPAYMENT'; daysAgo: number; partial: boolean; tie: number };

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Small deterministic PRNG so re-running the seed always produces the same demo khata. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function roundTo5Rupees(paise: number): number {
  return Math.max(1000, Math.round(paise / 500) * 500);
}

function roundTo10Rupees(paise: number): number {
  return Math.max(1000, Math.round(paise / 1000) * 1000);
}

function dateFor(daysAgo: number, slot: number, now: Date): Date {
  // Slot 0 is the earliest event of that day; at most 6 events/day per customer, all in the past.
  return new Date(now.getTime() - daysAgo * DAY_MS - (9 - slot) * HOUR_MS);
}

function txnSuffix(seq: number): string {
  return String(seq).padStart(3, '0');
}

/**
 * Builds one customer's chronological khata. Udhaar increases the tab; repayments
 * allocate FIFO across the oldest open udhaar rows and never exceed the open tab.
 */
function buildEntries(profile: SeedProfile, now: Date): PlannedEntry[] {
  const rng = mulberry32(hashString(profile.key));
  const rawEvents: RawEvent[] = [];
  let tie = 0;

  // History stops at delayMax + 2 days ago so every scheduled repayment already fell due.
  const oldestDay = profile.historyDays;
  const newestScheduledDay = profile.payDelayMaxDays + 2;
  for (let daysAgo = oldestDay; daysAgo >= newestScheduledDay; daysAgo -= profile.cadenceDays) {
    const amountPaise = roundTo5Rupees(randInt(rng, profile.amountMinPaise, profile.amountMaxPaise));
    const delayDays = randInt(rng, profile.payDelayMinDays, profile.payDelayMaxDays);
    const partial = rng() < profile.partialChance;
    rawEvents.push({ kind: 'UDHAAR', daysAgo, amountPaise, tie: tie++ });
    rawEvents.push({ kind: 'REPAYMENT', daysAgo: daysAgo - delayDays, partial, tie: tie++ });
  }
  for (const tail of profile.openTail) {
    rawEvents.push({ kind: 'UDHAAR', daysAgo: tail.daysAgo, amountPaise: tail.amountPaise, tie: tie++ });
  }

  // Oldest first, deterministic tie-break; then assign each day's time slots in order.
  rawEvents.sort((a, b) => b.daysAgo - a.daysAgo || a.tie - b.tie);
  const slotsUsed = new Map<number, number>();
  const open: { clientTxnId: string; remainingPaise: number }[] = [];
  const entries: PlannedEntry[] = [];
  let udhaarSeq = 0;
  let repaymentSeq = 0;

  for (const event of rawEvents) {
    const slot = slotsUsed.get(event.daysAgo) ?? 0;
    slotsUsed.set(event.daysAgo, slot + 1);
    const createdAt = dateFor(event.daysAgo, slot, now);

    if (event.kind === 'UDHAAR') {
      udhaarSeq += 1;
      const clientTxnId = `seed-${profile.key}-u-${txnSuffix(udhaarSeq)}`;
      open.push({ clientTxnId, remainingPaise: event.amountPaise });
      entries.push({
        clientTxnId,
        type: 'UDHAAR',
        amountPaise: event.amountPaise,
        createdAt,
        source: 'VOICE',
        transcript: `${profile.displayName}, ${formatINR(event.amountPaise)} udhaar`,
        allocations: [],
      });
      continue;
    }

    const totalOpen = open.reduce((sum, row) => sum + row.remainingPaise, 0);
    if (totalOpen <= 0) continue;
    let amountPaise = totalOpen;
    if (event.partial) {
      const partial = roundTo10Rupees(totalOpen * profile.partialFraction);
      amountPaise = partial >= totalOpen ? totalOpen : partial;
    }
    if (amountPaise <= 0) continue;

    let left = amountPaise;
    const allocations: PlannedAllocation[] = [];
    for (const udhaar of open) {
      if (left <= 0) break;
      if (udhaar.remainingPaise <= 0) continue;
      const take = Math.min(udhaar.remainingPaise, left);
      allocations.push({ udhaarTxnId: udhaar.clientTxnId, amountPaise: take });
      udhaar.remainingPaise -= take;
      left -= take;
    }
    if (left !== 0) throw new Error(`Seed allocation invariant failed for ${profile.key}`);

    repaymentSeq += 1;
    const source = repaymentSeq % 3 === 0 ? 'VOICE' : 'MANUAL';
    entries.push({
      clientTxnId: `seed-${profile.key}-r-${txnSuffix(repaymentSeq)}`,
      type: 'REPAYMENT',
      amountPaise,
      createdAt,
      source,
      transcript:
        source === 'VOICE'
          ? `${profile.displayName} repaid ${formatINR(amountPaise)}`
          : `Cash repayment by ${profile.displayName}: ${formatINR(amountPaise)}`,
      allocations,
    });
  }

  return entries;
}

/**
 * Seeds the demo deterministically with upserts, so it is safe on an empty DB and on a DB
 * where the seed already ran. Cached balances are recomputed from the stored ledger rows.
 * TODO(#5/#6): route these writes through the ledger service functions once they exist.
 */
export async function seedDemoData(client: PrismaClient, options: { now?: Date } = {}): Promise<SeedSummary> {
  const now = options.now ?? new Date();
  const plans = DEMO_PROFILES.map((profile) => ({ profile, entries: buildEntries(profile, now) }));

  return client.$transaction(
    async (tx) => {
      const merchantUser = await tx.user.upsert({
        where: { phone: DEMO_MERCHANT_PHONE },
        update: { name: 'Ganesh Rao', role: 'MERCHANT' },
        create: { phone: DEMO_MERCHANT_PHONE, name: 'Ganesh Rao', role: 'MERCHANT' },
      });
      const merchant = await tx.merchant.upsert({
        where: { userId: merchantUser.id },
        update: { shopName: 'Shree Ganesh Kirana', city: 'Tumakuru', qrCode: 'upi://pay?pa=ganeshkirana@demo' },
        create: {
          userId: merchantUser.id,
          shopName: 'Shree Ganesh Kirana',
          city: 'Tumakuru',
          qrCode: 'upi://pay?pa=ganeshkirana@demo',
        },
      });

      let entryCount = 0;
      let repaymentCount = 0;
      let allocationCount = 0;
      let demoCustomer: SeedSummary['demoCustomer'] | undefined;

      for (const { profile, entries } of plans) {
        const loginUser = profile.hasLogin
          ? await tx.user.upsert({
              where: { phone: profile.phone },
              update: { name: profile.name, role: 'CUSTOMER' },
              create: { phone: profile.phone, name: profile.name, role: 'CUSTOMER' },
            })
          : null;

        const customer = await tx.customer.upsert({
          where: { phone: profile.phone },
          update: { name: profile.name, ...(loginUser ? { userId: loginUser.id } : {}) },
          create: { phone: profile.phone, name: profile.name, ...(loginUser ? { userId: loginUser.id } : {}) },
        });
        const khata = await tx.merchantCustomer.upsert({
          where: { merchantId_customerId: { merchantId: merchant.id, customerId: customer.id } },
          update: { displayName: profile.displayName },
          create: { merchantId: merchant.id, customerId: customer.id, displayName: profile.displayName },
        });

        if (loginUser) {
          demoCustomer = {
            customerId: customer.id,
            userId: loginUser.id,
            phone: customer.phone,
            name: customer.name,
          };
        }

        const plannedTxnIds = entries.map((entry) => entry.clientTxnId);
        const entryIdByTxn = new Map<string, string>();
        for (const entry of entries) {
          const fields = {
            type: entry.type,
            amountPaise: entry.amountPaise,
            status: 'CONFIRMED' as const,
            customerAck: 'ACKNOWLEDGED' as const,
            source: entry.source,
            transcript: entry.transcript,
            createdByUserId: merchantUser.id,
            confirmedAt: entry.createdAt,
            createdAt: entry.createdAt,
          };
          const row = await tx.ledgerEntry.upsert({
            where: {
              merchantCustomerId_clientTxnId: { merchantCustomerId: khata.id, clientTxnId: entry.clientTxnId },
            },
            update: fields,
            create: { merchantCustomerId: khata.id, clientTxnId: entry.clientTxnId, ...fields },
          });
          entryIdByTxn.set(entry.clientTxnId, row.id);
          entryCount += 1;
          if (entry.type === 'REPAYMENT') repaymentCount += 1;
        }

        for (const entry of entries) {
          if (entry.type !== 'REPAYMENT') continue;
          const repaymentEntryId = entryIdByTxn.get(entry.clientTxnId)!;
          const udhaarEntryIds = entry.allocations.map((alloc) => entryIdByTxn.get(alloc.udhaarTxnId)!);
          await tx.repaymentAllocation.deleteMany({
            where: {
              repaymentEntryId,
              ...(udhaarEntryIds.length > 0 ? { udhaarEntryId: { notIn: udhaarEntryIds } } : {}),
            },
          });
          for (const alloc of entry.allocations) {
            const udhaarEntryId = entryIdByTxn.get(alloc.udhaarTxnId)!;
            await tx.repaymentAllocation.upsert({
              where: { repaymentEntryId_udhaarEntryId: { repaymentEntryId, udhaarEntryId } },
              update: { amountPaise: alloc.amountPaise },
              create: { repaymentEntryId, udhaarEntryId, amountPaise: alloc.amountPaise },
            });
            allocationCount += 1;
          }
        }

        // Remove seed-owned rows that an older seed version created so re-runs stay exact.
        const staleEntries = await tx.ledgerEntry.findMany({
          where: {
            merchantCustomerId: khata.id,
            clientTxnId: { startsWith: `seed-${profile.key}-`, notIn: plannedTxnIds },
          },
          select: { id: true },
        });
        if (staleEntries.length > 0) {
          const staleIds = staleEntries.map((entry) => entry.id);
          await tx.repaymentAllocation.deleteMany({
            where: { OR: [{ repaymentEntryId: { in: staleIds } }, { udhaarEntryId: { in: staleIds } }] },
          });
          await tx.ledgerEntry.deleteMany({ where: { id: { in: staleIds } } });
        }

        // Cache is derived from rows in the DB, never from the generator's assumptions.
        const confirmed = await tx.ledgerEntry.findMany({
          where: { merchantCustomerId: khata.id, status: 'CONFIRMED' },
          select: { type: true, amountPaise: true },
        });
        const outstandingPaise = confirmed.reduce((sum, entry) => {
          if (entry.type === 'UDHAAR') return sum + entry.amountPaise;
          if (entry.type === 'REPAYMENT') return sum - entry.amountPaise;
          // ADJUSTMENT sign semantics belong to the ledger module (#5); the seed creates none.
          return sum;
        }, 0);
        if (outstandingPaise < 0) {
          throw new Error(`Seed would leave khata ${khata.id} with a negative outstanding balance`);
        }
        await tx.merchantCustomer.update({ where: { id: khata.id }, data: { outstandingPaise } });
      }

      if (!demoCustomer) throw new Error('Demo customer profile with login is missing');

      return {
        merchantId: merchant.id,
        merchantName: merchant.shopName,
        merchantPhone: merchantUser.phone,
        customerCount: plans.length,
        entryCount,
        repaymentCount,
        allocationCount,
        demoCustomer,
      };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}
