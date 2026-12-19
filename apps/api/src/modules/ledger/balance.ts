import type { LedgerEntry as LedgerEntryModel } from '@prisma/client';
import type { LedgerEntryDirection } from '@udaan/shared';

/** Signed effect of a confirmed entry on the cached outstanding balance. */
export function balanceDelta(entry: Pick<LedgerEntryModel, 'type' | 'amountPaise' | 'direction'>): number {
  if (entry.type === 'UDHAAR') return entry.amountPaise;
  if (entry.type === 'REPAYMENT') return -entry.amountPaise;
  return entry.direction === 'INCREASE' ? entry.amountPaise : -entry.amountPaise;
}

/** A reversal is a linked, positive-amount adjustment with the exact opposite balance effect. */
export function reversalAdjustment(entry: Pick<LedgerEntryModel, 'type' | 'amountPaise' | 'direction'>) {
  return {
    amountPaise: entry.amountPaise,
    direction: balanceDelta(entry) > 0 ? 'DECREASE' as const satisfies LedgerEntryDirection : 'INCREASE' as const satisfies LedgerEntryDirection,
  };
}
