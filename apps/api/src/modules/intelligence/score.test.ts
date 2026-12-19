import { describe, expect, it } from 'vitest';
import { ShortlistBand } from '@udaan/shared';
import { computeRepaymentFeatures, scoreEntries, withBalanceGuard, type AssessmentEntry } from './score';

const now = new Date('2026-12-19T12:00:00.000Z');
const day = 24 * 60 * 60 * 1000;

function entry(
  id: string,
  overrides: Partial<AssessmentEntry> = {},
): AssessmentEntry {
  return {
    id,
    type: 'UDHAAR',
    amountPaise: 10_000,
    direction: null,
    status: 'CONFIRMED',
    customerAck: 'ACKNOWLEDGED',
    createdAt: new Date(now.getTime() - 40 * day),
    confirmedAt: null,
    reversesEntryId: null,
    reversedBy: null,
    allocationsAsRepayment: [],
    ...overrides,
  };
}

describe('repayment intelligence scoring', () => {
  it('requires three fully repaid acknowledged tabs and never assigns thin history a low band', () => {
    const oneOpenTab = entry('open');
    const result = scoreEntries([oneOpenTab], now);
    expect(result.features.repaidTabs).toBe(0);
    expect(result.score).toBe(50);
    expect(result.band).toBe(ShortlistBand.INSUFFICIENT_EVIDENCE);
    expect(result.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it('counts only confirmed, acknowledged, non-reversed repayment evidence', () => {
    const debts = [0, 1, 2].map((index) => entry(`debt-${index}`, {
      amountPaise: 10_000,
      createdAt: new Date(now.getTime() - (35 - index * 5) * day),
      allocationsAsRepayment: [],
    }));
    const repayments = debts.map((debt, index) => entry(`repayment-${index}`, {
      type: 'REPAYMENT',
      amountPaise: 10_000,
      createdAt: new Date(debt.createdAt.getTime() + 3 * day),
      confirmedAt: new Date(debt.createdAt.getTime() + 3 * day),
      allocationsAsRepayment: [{ udhaarEntryId: debt.id, amountPaise: 10_000 }],
    }));
    const disputedDebt = entry('disputed-debt', { customerAck: 'DISPUTED' });
    const disputedRepayment = entry('disputed-repayment', {
      type: 'REPAYMENT',
      customerAck: 'DISPUTED',
      allocationsAsRepayment: [{ udhaarEntryId: 'debt-0', amountPaise: 5000 }],
    });
    const pendingDraft = entry('pending', { status: 'PENDING_CONFIRMATION' });
    const reversedDebt = entry('reversed-debt', { reversedBy: { id: 'reverse-counter' } });
    const reverseCounter = entry('reverse-counter', { type: 'ADJUSTMENT', reversesEntryId: 'reversed-debt' });

    const features = computeRepaymentFeatures([
      ...debts, ...repayments, disputedDebt, disputedRepayment, pendingDraft, reversedDebt, reverseCounter,
    ], now);

    expect(features.repaidTabs).toBe(3);
    expect(features.onTimeTabs).toBe(3);
    expect(features.currentOnTimeStreak).toBe(3);
    expect(features.disputeCount).toBe(2);
    expect(features.eligibleUdhaarCount).toBe(3);
  });

  it('measures recent acknowledged udhaar spend and uses the documented 30-day on-time proxy', () => {
    const recentDebt = entry('recent', {
      amountPaise: 12_500,
      createdAt: new Date(now.getTime() - 25 * day),
    });
    const oldDebt = entry('old', {
      amountPaise: 35_000,
      createdAt: new Date(now.getTime() - 60 * day),
    });
    const recentRepayment = entry('recent-repayment', {
      type: 'REPAYMENT',
      createdAt: new Date(now.getTime() - 10 * day),
      confirmedAt: new Date(now.getTime() - 10 * day),
      allocationsAsRepayment: [{ udhaarEntryId: recentDebt.id, amountPaise: recentDebt.amountPaise }],
    });
    const features = computeRepaymentFeatures([recentDebt, oldDebt, recentRepayment], now);
    expect(features.monthlySpendPaise).toBe(12_500);
    expect(features.repaidTabs).toBe(1);
    expect(features.onTimeTabs).toBe(1);
  });

  it('does not mark a khata late based on a fully repaid old tab when its open tab is recent', () => {
    const oldDebt = entry('old-debt', {
      amountPaise: 5_000,
      createdAt: new Date(now.getTime() - 60 * day),
    });
    const oldRepayment = entry('old-repayment', {
      type: 'REPAYMENT',
      amountPaise: 5_000,
      createdAt: new Date(now.getTime() - 55 * day),
      confirmedAt: new Date(now.getTime() - 55 * day),
      allocationsAsRepayment: [{ udhaarEntryId: oldDebt.id, amountPaise: oldDebt.amountPaise }],
    });
    const recentDebt = entry('recent-debt', {
      amountPaise: 3_000,
      createdAt: new Date(now.getTime() - day),
    });

    const features = computeRepaymentFeatures([oldDebt, oldRepayment, recentDebt], now);

    expect(features.oldestOpenTabDays).toBeNull();
  });

  it('uses confirmed outstanding tabs for late aging regardless of customer acknowledgement', () => {
    const disputedOldDebt = entry('disputed-old-debt', {
      amountPaise: 5_000,
      customerAck: 'DISPUTED',
      createdAt: new Date(now.getTime() - 45 * day),
    });

    const features = computeRepaymentFeatures([disputedOldDebt], now);

    expect(features.oldestOpenTabDays).toBe(45);
  });

  it('reports the true age of the oldest open acknowledged tab for the lender, skipping disputed tabs', () => {
    const disputedOld = entry('disputed-old', { customerAck: 'DISPUTED', createdAt: new Date(now.getTime() - 90 * day) });
    const pendingOld = entry('pending-old', { customerAck: 'PENDING', createdAt: new Date(now.getTime() - 80 * day) });
    const acknowledged = entry('ack', { createdAt: new Date(now.getTime() - 10 * day) });
    const features = computeRepaymentFeatures([disputedOld, pendingOld, acknowledged], now);
    expect(features.oldestOpenTabDays).toBe(90);
    expect(features.oldestAcknowledgedOpenTabAgeDays).toBe(10);
  });

  it('reports no open tab when the khata balance is zero (tab written off by an adjustment)', () => {
    const writtenOff = entry('written-off', { createdAt: new Date(now.getTime() - 70 * day) });
    const features = computeRepaymentFeatures([writtenOff], now);
    expect(features.oldestOpenTabDays).toBe(70);
    expect(withBalanceGuard(features, 0)).toMatchObject({ oldestOpenTabDays: null, oldestAcknowledgedOpenTabAgeDays: null });
    expect(withBalanceGuard(features, 500)).toBe(features);
  });

  it('uses deterministic reason codes, bands, and bounded scores for sufficient history', () => {
    const debts = [0, 1, 2].map((index) => entry(`tab-${index}`, {
      createdAt: new Date(now.getTime() - (20 - index * 5) * day),
      allocationsAsRepayment: [],
    }));
    const repayments = debts.map((debt, index) => entry(`paid-${index}`, {
      type: 'REPAYMENT',
      createdAt: new Date(debt.createdAt.getTime() + 2 * day),
      confirmedAt: new Date(debt.createdAt.getTime() + 2 * day),
      allocationsAsRepayment: [{ udhaarEntryId: debt.id, amountPaise: debt.amountPaise }],
    }));
    const result = scoreEntries([...debts, ...repayments], now);
    expect(result.band).toBe(ShortlistBand.STRONG);
    expect(result.score).toBeGreaterThanOrEqual(75);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.reasons.map((reason) => reason.code)).toMatchSnapshot();
  });
});
