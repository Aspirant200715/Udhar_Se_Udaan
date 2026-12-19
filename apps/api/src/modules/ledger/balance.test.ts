import { describe, expect, it } from 'vitest';
import { balanceDelta, reversalAdjustment } from './balance';

describe('ledger balance math', () => {
  it('applies fixed directions to udhaar and repayment and explicit directions to adjustments', () => {
    expect(balanceDelta({ type: 'UDHAAR', amountPaise: 10_000, direction: null })).toBe(10_000);
    expect(balanceDelta({ type: 'REPAYMENT', amountPaise: 2_500, direction: null })).toBe(-2_500);
    expect(balanceDelta({ type: 'ADJUSTMENT', amountPaise: 700, direction: 'INCREASE' })).toBe(700);
    expect(balanceDelta({ type: 'ADJUSTMENT', amountPaise: 700, direction: 'DECREASE' })).toBe(-700);
  });

  it('builds a positive-amount adjustment in the opposite direction for a reversal', () => {
    expect(reversalAdjustment({ type: 'UDHAAR', amountPaise: 10_000, direction: null }))
      .toEqual({ amountPaise: 10_000, direction: 'DECREASE' });
    expect(reversalAdjustment({ type: 'ADJUSTMENT', amountPaise: 700, direction: 'DECREASE' }))
      .toEqual({ amountPaise: 700, direction: 'INCREASE' });
    expect(reversalAdjustment({ type: 'REPAYMENT', amountPaise: 2_500, direction: null }))
      .toEqual({ amountPaise: 2_500, direction: 'INCREASE' });
  });
});
