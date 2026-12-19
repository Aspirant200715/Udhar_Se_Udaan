import type {
  AccountStatus, ConsentStatus, CustomerAck, EntrySource, LedgerEntryDirection, LedgerEntryStatus, LedgerEntryType,
  LenderDecision, OfferStatus, PaymentStatus, Role, SettlementStatus, ShortlistBand,
} from './enums';
import type { Paise } from './money';

// API-facing shapes. Dates are ISO strings. Amounts are integer paise.
export type User = { id: string; phone: string; role: Role; name: string };
export type Merchant = { id: string; userId: string; shopName: string; city: string; qrCode: string };
export type Customer = { id: string; phone: string; name: string };
export type MerchantCustomer = { id: string; merchantId: string; customerId: string; displayName: string; outstandingPaise: Paise };

export type LedgerEntry = {
  id: string;
  merchantCustomerId: string;
  clientTxnId: string;
  type: LedgerEntryType;
  amountPaise: Paise;
  direction?: LedgerEntryDirection;
  status: LedgerEntryStatus;
  customerAck: CustomerAck;
  source: EntrySource;
  transcript?: string;
  reversesEntryId?: string;
  createdAt: string;
  confirmedAt?: string;
};

export type VoiceExtraction = {
  transcript: string;
  language: string;
  customerName: string | null;
  amountPaise: Paise | null;
  type: LedgerEntryType | null;
  confidence: number; // 0..1, below 0.7 the UI forces manual review
};

export type ShortlistReason = { code: string; text: string };
export type CreditAssessment = {
  id: string;
  merchantCustomerId: string;
  band: ShortlistBand;
  score: number; // 0..100, explainable rules, no protected attributes
  reasons: ShortlistReason[];
  modelVersion: string;
  createdAt: string;
};

export type ConsentRecord = {
  id: string; customerId: string; purpose: 'LENDER_DATA_SHARE'; status: ConsentStatus;
  scope: string[]; grantedAt: string; revokedAt?: string;
};

export type LenderAssessment = {
  id: string; customerId: string; consentId: string; decision: LenderDecision;
  limitPaise: Paise; reasons: string[]; createdAt: string;
};

export type KFS = {
  lender: string; limitPaise: Paise; interestFreeDays: number; annualRatePct: string;
  lateFeePaise: Paise; processingFeePaise: Paise; grievanceContact: string; version: string;
};

export type CreditOffer = {
  id: string; customerId: string; lenderAssessmentId: string; status: OfferStatus;
  limitPaise: Paise; expiresAt: string; kfs: KFS;
};

export type PostpaidAccount = {
  id: string; customerId: string; status: AccountStatus;
  limitPaise: Paise; availablePaise: Paise; outstandingPaise: Paise; dueDate?: string;
};

export type PaymentAttempt = {
  id: string; accountId: string; merchantId: string; clientTxnId: string;
  amountPaise: Paise; status: PaymentStatus; failureReason?: string; createdAt: string;
};

export type MerchantSettlement = {
  id: string; paymentAttemptId: string; merchantId: string; amountPaise: Paise;
  status: SettlementStatus; settledAt?: string;
};
