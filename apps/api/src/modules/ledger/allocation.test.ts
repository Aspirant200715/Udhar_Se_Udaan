import { describe, expect, it } from 'vitest';
import { planRepaymentAllocations } from './allocation';

describe('planRepaymentAllocations', () => {
  it('allocates oldest-first across partial and fully repaid debts', () => {
    expect(planRepaymentAllocations(650, [
      { udhaarEntryId: 'oldest', amountPaise: 500, allocatedPaise: 200 },
      { udhaarEntryId: 'next', amountPaise: 400, allocatedPaise: 0 },
    ])).toEqual([
      { udhaarEntryId: 'oldest', amountPaise: 300 },
      { udhaarEntryId: 'next', amountPaise: 350 },
    ]);
  });

  it('returns null when eligible udhaar capacity is insufficient', () => {
    expect(planRepaymentAllocations(301, [
      { udhaarEntryId: 'only', amountPaise: 500, allocatedPaise: 200 },
    ])).toBeNull();
  });

  it('does not allocate zero or negative capacity', () => {
    expect(planRepaymentAllocations(100, [
      { udhaarEntryId: 'full', amountPaise: 100, allocatedPaise: 100 },
      { udhaarEntryId: 'over-allocated', amountPaise: 50, allocatedPaise: 60 },
      { udhaarEntryId: 'next', amountPaise: 100, allocatedPaise: 0 },
    ])).toEqual([{ udhaarEntryId: 'next', amountPaise: 100 }]);
  });
});
