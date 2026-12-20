import { describe, expect, it } from 'vitest';
import type { RepaymentFeatures } from '../intelligence/score';
import { MAX_LIMIT_PAISE, MIN_LIMIT_PAISE, simulateLender } from './lender';

const features = (overrides: Partial<RepaymentFeatures> = {}): RepaymentFeatures => ({
  repaidTabs: 6,
  onTimeTabs: 6,
  onTimeSharePct: 100,
  averageDaysToRepay: 3,
  currentOnTimeStreak: 6,
  monthlySpendPaise: 50_000,
  disputeCount: 0,
  historyDays: 45,
  eligibleUdhaarCount: 7,
  oldestOpenTabDays: null,
  oldestAcknowledgedOpenTabAgeDays: null,
  ...overrides,
});

describe('simulated lender rules', () => {
  it('refers a customer with no khata or fewer than 3 repaid tabs, with limit 0', () => {
    expect(simulateLender([])).toMatchObject({ decision: 'REFER', limitPaise: 0 });
    const thin = simulateLender([features({ repaidTabs: 1, onTimeTabs: 1 }), features({ repaidTabs: 1, onTimeTabs: 1 })]);
    expect(thin).toMatchObject({ decision: 'REFER', limitPaise: 0 });
    expect(thin.reasons[1]).toContain('Only 2 fully repaid tabs across 2 shops');
  });

  it('combines evidence across shops', () => {
    const result = simulateLender([features({ repaidTabs: 2, onTimeTabs: 2 }), features({ repaidTabs: 1, onTimeTabs: 1 })]);
    expect(result.decision).toBe('APPROVED');
  });

  it('declines a long-unpaid tab at any shop and a low on-time share', () => {
    expect(simulateLender([features(), features({ oldestAcknowledgedOpenTabAgeDays: 61 })]).decision).toBe('DECLINED');
    expect(simulateLender([features({ oldestAcknowledgedOpenTabAgeDays: 60 })]).decision).toBe('APPROVED');
    // The merchant-view aging field alone (disputed or unacknowledged tab) never declines.
    expect(simulateLender([features({ oldestOpenTabDays: 90 })]).decision).toBe('APPROVED');
    expect(simulateLender([features({ repaidTabs: 10, onTimeTabs: 5 })]).decision).toBe('DECLINED');
    expect(simulateLender([features({ repaidTabs: 10, onTimeTabs: 6 })]).decision).toBe('APPROVED');
  });

  it('refers when there are too many disputes', () => {
    expect(simulateLender([features({ disputeCount: 3 })]).decision).toBe('REFER');
  });

  it('keeps every approved limit inside the ₹2,500–₹10,000 band', () => {
    const best = simulateLender([features({ repaidTabs: 20, onTimeTabs: 20, historyDays: 90, monthlySpendPaise: 500_000 })]);
    expect(best.limitPaise).toBe(MAX_LIMIT_PAISE);
    const disputed = simulateLender([features({ repaidTabs: 3, onTimeTabs: 2, disputeCount: 2 })]);
    expect(disputed).toMatchObject({ decision: 'APPROVED', limitPaise: MIN_LIMIT_PAISE });
    expect(disputed.reasons.at(-1)).toContain('capped');
  });

  it('is deterministic and always labels itself simulated', () => {
    const input = [features({ repaidTabs: 12, onTimeTabs: 11, historyDays: 70 })];
    expect(simulateLender(input)).toEqual(simulateLender(input));
    expect(simulateLender(input)).toMatchObject({ decision: 'APPROVED', limitPaise: 250_000 + 250_000 + 250_000 + 100_000 });
    for (const result of [simulateLender([]), simulateLender(input)]) {
      expect(result.reasons[0]).toMatch(/^Simulated lender/);
    }
  });
});
