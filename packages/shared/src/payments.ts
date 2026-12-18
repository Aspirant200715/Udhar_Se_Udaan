import type { PaymentStatus } from './enums';

// Allowed payment transitions. The API rejects anything not listed here.
// A timeout is NOT a transition: the client must reconcile with GET /payments/:id before retrying.
export const PAYMENT_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  CREATED: ['AUTHORIZED', 'FAILED', 'EXPIRED'],
  AUTHORIZED: ['SETTLED', 'REVERSED'],
  FAILED: [],
  EXPIRED: [],
  REVERSED: [],
  SETTLED: [],
};

export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from].includes(to);
}

export function isTerminal(s: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[s].length === 0;
}
