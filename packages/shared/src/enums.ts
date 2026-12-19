// Single source of truth for status values. Mirrors enums in apps/api/prisma/schema.prisma.
export const Role = { MERCHANT: 'MERCHANT', CUSTOMER: 'CUSTOMER', ADMIN: 'ADMIN' } as const;
export type Role = (typeof Role)[keyof typeof Role];

export const LedgerEntryType = { UDHAAR: 'UDHAAR', REPAYMENT: 'REPAYMENT', ADJUSTMENT: 'ADJUSTMENT' } as const;
export type LedgerEntryType = (typeof LedgerEntryType)[keyof typeof LedgerEntryType];

// Direction is set only on ADJUSTMENT rows; UDHAAR always increases and REPAYMENT always decreases the tab.
export const LedgerEntryDirection = { INCREASE: 'INCREASE', DECREASE: 'DECREASE' } as const;
export type LedgerEntryDirection = (typeof LedgerEntryDirection)[keyof typeof LedgerEntryDirection];

// PENDING_CONFIRMATION: unconfirmed draft. DISCARDED: merchant explicitly abandoned a draft.
// Neither state counts in balances.
export const LedgerEntryStatus = {
  PENDING_CONFIRMATION: 'PENDING_CONFIRMATION',
  CONFIRMED: 'CONFIRMED',
  REVERSED: 'REVERSED',
  DISCARDED: 'DISCARDED',
} as const;
export type LedgerEntryStatus = (typeof LedgerEntryStatus)[keyof typeof LedgerEntryStatus];

// The customer's own acknowledgement (SMS confirm/dispute). Only ACKNOWLEDGED entries count as repayment evidence.
export const CustomerAck = { PENDING: 'PENDING', ACKNOWLEDGED: 'ACKNOWLEDGED', DISPUTED: 'DISPUTED' } as const;
export type CustomerAck = (typeof CustomerAck)[keyof typeof CustomerAck];

export const EntrySource = { VOICE: 'VOICE', MANUAL: 'MANUAL' } as const;
export type EntrySource = (typeof EntrySource)[keyof typeof EntrySource];

// AI shortlist band. INSUFFICIENT_EVIDENCE is not a negative judgement.
export const ShortlistBand = {
  STRONG: 'STRONG',
  GOOD: 'GOOD',
  INSUFFICIENT_EVIDENCE: 'INSUFFICIENT_EVIDENCE',
  NOT_SHORTLISTED: 'NOT_SHORTLISTED',
} as const;
export type ShortlistBand = (typeof ShortlistBand)[keyof typeof ShortlistBand];

export const ConsentStatus = { GRANTED: 'GRANTED', REVOKED: 'REVOKED' } as const;
export type ConsentStatus = (typeof ConsentStatus)[keyof typeof ConsentStatus];

export const LenderDecision = { APPROVED: 'APPROVED', DECLINED: 'DECLINED', REFER: 'REFER' } as const;
export type LenderDecision = (typeof LenderDecision)[keyof typeof LenderDecision];

export const OfferStatus = { OFFERED: 'OFFERED', ACCEPTED: 'ACCEPTED', DECLINED: 'DECLINED', EXPIRED: 'EXPIRED' } as const;
export type OfferStatus = (typeof OfferStatus)[keyof typeof OfferStatus];

export const AccountStatus = { ACTIVE: 'ACTIVE', SUSPENDED: 'SUSPENDED', CLOSED: 'CLOSED' } as const;
export type AccountStatus = (typeof AccountStatus)[keyof typeof AccountStatus];

export const PaymentStatus = {
  CREATED: 'CREATED',
  AUTHORIZED: 'AUTHORIZED',
  FAILED: 'FAILED',
  EXPIRED: 'EXPIRED',
  REVERSED: 'REVERSED',
  SETTLED: 'SETTLED',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const SettlementStatus = { PENDING: 'PENDING', SETTLED: 'SETTLED', FAILED: 'FAILED' } as const;
export type SettlementStatus = (typeof SettlementStatus)[keyof typeof SettlementStatus];

// Client-side sync state for offline ledger drafts. Never sent to the server as truth.
export const SyncState = { PENDING: 'PENDING', SYNCED: 'SYNCED', FAILED: 'FAILED', CONFLICTED: 'CONFLICTED' } as const;
export type SyncState = (typeof SyncState)[keyof typeof SyncState];
