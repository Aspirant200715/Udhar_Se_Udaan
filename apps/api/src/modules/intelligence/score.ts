import { ShortlistBand, type ShortlistReason } from '@udaan/shared';

export const MODEL_VERSION = 'repayment-rules-v1';
export const ON_TIME_PROXY_DAYS = 30;
export const MIN_REPAID_TABS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export type AssessmentEntry = {
  id: string;
  type: 'UDHAAR' | 'REPAYMENT' | 'ADJUSTMENT';
  amountPaise: number;
  direction: 'INCREASE' | 'DECREASE' | null;
  status: 'PENDING_CONFIRMATION' | 'CONFIRMED' | 'REVERSED' | 'DISCARDED';
  customerAck: 'PENDING' | 'ACKNOWLEDGED' | 'DISPUTED';
  createdAt: Date;
  confirmedAt: Date | null;
  reversesEntryId: string | null;
  reversedBy: { id: string } | null;
  allocationsAsRepayment: Array<{ udhaarEntryId: string; amountPaise: number }>;
};

export type RepaymentFeatures = {
  repaidTabs: number;
  onTimeTabs: number;
  onTimeSharePct: number;
  averageDaysToRepay: number | null;
  currentOnTimeStreak: number;
  monthlySpendPaise: number;
  disputeCount: number;
  historyDays: number;
  eligibleUdhaarCount: number;
  /** Merchant aging view: age of the oldest unpaid confirmed tab, only once it is past 30 days (else null). */
  oldestOpenTabDays: number | null;
  /** Lender view: true age of the oldest unpaid acknowledged tab. Disputed and unacknowledged tabs are left out. */
  oldestAcknowledgedOpenTabAgeDays: number | null;
};

export type ScoredAssessment = {
  score: number;
  band: (typeof ShortlistBand)[keyof typeof ShortlistBand];
  reasons: ShortlistReason[];
  features: RepaymentFeatures;
};

export function computeRepaymentFeatures(entries: AssessmentEntry[], now: Date): RepaymentFeatures {
  const effective = entries.filter((entry) =>
    entry.status === 'CONFIRMED' &&
    !entry.reversesEntryId &&
    !entry.reversedBy,
  );
  const eligible = effective.filter((entry) => entry.customerAck === 'ACKNOWLEDGED');
  const eligibleIds = new Set(eligible.map((entry) => entry.id));
  const udhaars = eligible.filter((entry) => entry.type === 'UDHAAR');
  const repayments = eligible.filter((entry) => entry.type === 'REPAYMENT');
  const outstandingDebts = effective.filter((entry) =>
    entry.type === 'UDHAAR' || (entry.type === 'ADJUSTMENT' && entry.direction === 'INCREASE'),
  );
  const outstandingDebtIds = new Set(outstandingDebts.map((entry) => entry.id));
  const effectiveRepayments = effective.filter((entry) => entry.type === 'REPAYMENT');
  const outstandingAllocations = new Map<string, number>();
  for (const repayment of effectiveRepayments) {
    for (const allocation of repayment.allocationsAsRepayment) {
      if (!outstandingDebtIds.has(allocation.udhaarEntryId)) continue;
      outstandingAllocations.set(
        allocation.udhaarEntryId,
        (outstandingAllocations.get(allocation.udhaarEntryId) ?? 0) + allocation.amountPaise,
      );
    }
  }
  const openDebts = outstandingDebts
    .filter((debt) => debt.amountPaise - (outstandingAllocations.get(debt.id) ?? 0) > 0)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const oldestOpenTab = openDebts.find((debt) => debt.createdAt.getTime() < now.getTime() - 30 * DAY_MS);
  const oldestAcknowledgedOpenTab = openDebts.find((debt) => debt.customerAck === 'ACKNOWLEDGED');
  const allocationRows: Array<{ debtId: string; repaymentId: string; amountPaise: number; repaidAt: Date }> = [];

  for (const repayment of repayments) {
    const repaidAt = repayment.confirmedAt ?? repayment.createdAt;
    for (const allocation of repayment.allocationsAsRepayment) {
      if (eligibleIds.has(allocation.udhaarEntryId)) {
        allocationRows.push({
          debtId: allocation.udhaarEntryId,
          repaymentId: repayment.id,
          amountPaise: allocation.amountPaise,
          repaidAt,
        });
      }
    }
  }

  const fullyRepaid: Array<{ completedAt: Date; daysToRepay: number; onTime: boolean }> = [];
  for (const debt of udhaars) {
    let total = 0;
    let completedAt: Date | null = null;
    const allocations = allocationRows
      .filter((allocation) => allocation.debtId === debt.id)
      .sort((a, b) => a.repaidAt.getTime() - b.repaidAt.getTime() || a.repaymentId.localeCompare(b.repaymentId));
    for (const allocation of allocations) {
      total += allocation.amountPaise;
      if (total >= debt.amountPaise) {
        completedAt = allocation.repaidAt;
        break;
      }
    }
    if (completedAt) {
      const daysToRepay = Math.max(0, (completedAt.getTime() - debt.createdAt.getTime()) / DAY_MS);
      fullyRepaid.push({ completedAt, daysToRepay, onTime: daysToRepay <= ON_TIME_PROXY_DAYS });
    }
  }

  fullyRepaid.sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime());
  let currentOnTimeStreak = 0;
  for (const tab of fullyRepaid) {
    if (!tab.onTime) break;
    currentOnTimeStreak += 1;
  }
  const onTimeTabs = fullyRepaid.filter((tab) => tab.onTime).length;
  const disputes = effective.filter((entry) => entry.customerAck === 'DISPUTED').length;
  const oldest = eligible
    .map((entry) => entry.createdAt.getTime())
    .sort((a, b) => a - b)[0];
  const monthlyCutoff = now.getTime() - 30 * DAY_MS;
  const monthlySpendPaise = udhaars
    .filter((entry) => entry.createdAt.getTime() >= monthlyCutoff && entry.createdAt.getTime() <= now.getTime())
    .reduce((sum, entry) => sum + entry.amountPaise, 0);

  return {
    repaidTabs: fullyRepaid.length,
    onTimeTabs,
    onTimeSharePct: fullyRepaid.length ? Math.round((onTimeTabs / fullyRepaid.length) * 100) : 0,
    averageDaysToRepay: fullyRepaid.length
      ? Math.round((fullyRepaid.reduce((sum, tab) => sum + tab.daysToRepay, 0) / fullyRepaid.length) * 10) / 10
      : null,
    currentOnTimeStreak,
    monthlySpendPaise,
    disputeCount: disputes,
    historyDays: oldest === undefined ? 0 : Math.max(0, Math.floor((now.getTime() - oldest) / DAY_MS)),
    eligibleUdhaarCount: udhaars.length,
    oldestOpenTabDays: oldestOpenTab ? ageDays(oldestOpenTab.createdAt, now) : null,
    oldestAcknowledgedOpenTabAgeDays: oldestAcknowledgedOpenTab ? ageDays(oldestAcknowledgedOpenTab.createdAt, now) : null,
  };
}

function ageDays(from: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / DAY_MS));
}

/**
 * A tab written off with an ADJUSTMENT DECREASE has no repayment allocation, so it still looks open.
 * When the khata's cached balance is zero nothing is owed, so no tab can be late.
 */
export function withBalanceGuard(features: RepaymentFeatures, outstandingPaise: number): RepaymentFeatures {
  return outstandingPaise > 0 ? features : { ...features, oldestOpenTabDays: null, oldestAcknowledgedOpenTabAgeDays: null };
}

export function scoreRepaymentFeatures(features: RepaymentFeatures): ScoredAssessment {
  const reasons: ShortlistReason[] = [];
  if (features.repaidTabs < MIN_REPAID_TABS) {
    reasons.push({
      code: 'INSUFFICIENT_REPAID_TABS',
      text: `Only ${features.repaidTabs} fully repaid tabs; at least ${MIN_REPAID_TABS} are needed to assess repayment patterns.`,
    });
    reasons.push({
      code: 'ACKNOWLEDGED_HISTORY',
      text: `${features.eligibleUdhaarCount} acknowledged udhaar tabs are available; disputed, pending and reversed entries are excluded.`,
    });
    if (features.disputeCount > 0) {
      reasons.push({ code: 'DISPUTED_ENTRIES', text: `${features.disputeCount} confirmed entries are disputed and were not counted as repayment evidence.` });
    }
    return {
      score: 50,
      band: ShortlistBand.INSUFFICIENT_EVIDENCE,
      reasons,
      features,
    };
  }

  const onTimePoints = Math.round(features.onTimeSharePct * 0.4);
  const averageDays = features.averageDaysToRepay ?? Number.POSITIVE_INFINITY;
  const speedPoints = averageDays <= 7 ? 20 : averageDays <= 14 ? 15 : averageDays <= 30 ? 10 : 0;
  const streakPoints = features.currentOnTimeStreak >= 5 ? 15 : features.currentOnTimeStreak >= 3 ? 10 : features.currentOnTimeStreak >= 1 ? 5 : 0;
  const spendPoints = Math.min(10, Math.floor(features.monthlySpendPaise / 50_000));
  const disputePoints = features.disputeCount === 0 ? 15 : features.disputeCount === 1 ? 8 : 0;
  const historyPoints = features.historyDays >= 60 ? 5 : features.historyDays >= 30 ? 3 : 0;
  const score = Math.max(0, Math.min(100, onTimePoints + speedPoints + streakPoints + spendPoints + disputePoints + historyPoints));
  const band = score >= 75
    ? ShortlistBand.STRONG
    : score >= 55
      ? ShortlistBand.GOOD
      : ShortlistBand.NOT_SHORTLISTED;

  reasons.push({
    code: 'ON_TIME_REPAYMENTS',
    text: `${features.onTimeTabs} of ${features.repaidTabs} fully repaid tabs were cleared within the 30-day proxy (${features.onTimeSharePct}%).`,
  });
  reasons.push({
    code: 'AVERAGE_REPAYMENT_DAYS',
    text: features.averageDaysToRepay === null
      ? 'There is not enough completed repayment data to calculate an average.'
      : `Fully repaid tabs took an average of ${features.averageDaysToRepay} days to clear.`,
  });
  reasons.push({
    code: 'REPAYMENT_STREAK',
    text: `Current consecutive within-30-day repayment streak: ${features.currentOnTimeStreak}.`,
  });
  reasons.push({
    code: 'MONTHLY_SPEND',
    text: `Acknowledged udhaar recorded in the last 30 days: ₹${(features.monthlySpendPaise / 100).toFixed(2)}.`,
  });
  reasons.push({
    code: 'HISTORY_LENGTH',
    text: `Acknowledged ledger history spans ${features.historyDays} days.`,
  });
  reasons.push({
    code: 'DISPUTED_ENTRIES',
    text: features.disputeCount
      ? `${features.disputeCount} confirmed entries are disputed; they were excluded from repayment evidence.`
      : 'No confirmed disputed entries are present in the assessed history.',
  });
  return { score, band, reasons, features };
}

export function scoreEntries(entries: AssessmentEntry[], now: Date): ScoredAssessment {
  return scoreRepaymentFeatures(computeRepaymentFeatures(entries, now));
}
