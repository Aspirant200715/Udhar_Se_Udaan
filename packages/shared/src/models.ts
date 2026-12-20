import { z } from 'zod';
import {
  AccountStatus, ConsentStatus, CustomerAck, EntrySource, LedgerEntryDirection, LedgerEntryStatus, LedgerEntryType,
  LenderDecision, OfferStatus, PaymentStatus, Role, SettlementStatus, ShortlistBand,
} from './enums';
import { Id, IsoDateTime, PaiseAmount, PaiseOrZero, Phone, ClientTxnId } from './primitives';

// API-facing response shapes. Types are inferred from these schemas, never written by hand.
// Fields that are NULL in the database are `.nullable()` (sent as null), not optional.

export const UserSchema = z.object({ id: Id, phone: Phone, role: z.nativeEnum(Role), name: z.string() });
export type User = z.infer<typeof UserSchema>;

export const MerchantSchema = z.object({
  id: Id,
  userId: Id,
  shopName: z.string(),
  city: z.string(),
  qrCode: z.string().describe('Simulated UPI QR payload'),
});
export type Merchant = z.infer<typeof MerchantSchema>;

export const CustomerSchema = z.object({ id: Id, phone: Phone, name: z.string() });
export type Customer = z.infer<typeof CustomerSchema>;

export const MerchantCustomerSchema = z.object({
  id: Id,
  merchantId: Id,
  customerId: Id,
  displayName: z.string().describe('Name the shopkeeper uses, e.g. "Sunita didi"'),
  customerName: z.string(),
  customerPhone: Phone,
  outstandingPaise: PaiseOrZero,
  lastEntryAt: IsoDateTime.nullable(),
});
export type MerchantCustomer = z.infer<typeof MerchantCustomerSchema>;

export const LedgerEntrySchema = z.object({
  id: Id,
  merchantCustomerId: Id,
  clientTxnId: ClientTxnId,
  type: z.nativeEnum(LedgerEntryType),
  amountPaise: PaiseAmount,
  direction: z.nativeEnum(LedgerEntryDirection).nullable().describe('Set only on ADJUSTMENT entries'),
  status: z.nativeEnum(LedgerEntryStatus),
  customerAck: z.nativeEnum(CustomerAck),
  source: z.nativeEnum(EntrySource),
  transcript: z.string().nullable(),
  reversesEntryId: Id.nullable(),
  createdAt: IsoDateTime,
  confirmedAt: IsoDateTime.nullable(),
});
export type LedgerEntry = z.infer<typeof LedgerEntrySchema>;

export const RepaymentAllocationSchema = z.object({
  udhaarEntryId: Id,
  amountPaise: PaiseAmount,
});
export type RepaymentAllocation = z.infer<typeof RepaymentAllocationSchema>;

export const VoiceCandidateSchema = z.object({
  merchantCustomerId: Id,
  displayName: z.string(),
  score: z.number().min(0).max(1),
  phoneLast4: z.string().optional().describe('Tells apart customers who share a name'),
});
export type VoiceCandidate = z.infer<typeof VoiceCandidateSchema>;

export const VoiceExtractionSchema = z.object({
  transcript: z.string(),
  language: z.string().describe('BCP-47 code, e.g. hi-IN, kn-IN'),
  customerName: z.string().nullable(),
  candidates: z.array(VoiceCandidateSchema).describe('Existing khatas that match the spoken name; empty if none'),
  amountPaise: PaiseAmount.nullable(),
  type: z.nativeEnum(LedgerEntryType).nullable(),
  confidence: z.number().min(0).max(1).describe('Below 0.7 the app forces manual review'),
  suggestedCustomerId: Id.nullable().optional().describe('Khata the AI is sure about; the shopkeeper still confirms'),
  ambiguous: z.boolean().optional().describe('Several khatas share the spoken name and nothing said tells them apart'),
  aiAssisted: z.boolean().optional().describe('The Groq language model helped read this note'),
});
export type VoiceExtraction = z.infer<typeof VoiceExtractionSchema>;

export const KhataScanItemSchema = z.object({
  rawText: z.string().describe('Line read from the handwritten khata page'),
  customerName: z.string().nullable(),
  candidates: z.array(VoiceCandidateSchema).describe('Existing khatas that match the written name; empty if none'),
  amountPaise: PaiseAmount.nullable(),
  type: z.enum([LedgerEntryType.UDHAAR, LedgerEntryType.REPAYMENT]).nullable(),
  note: z.string().nullable().describe('Optional item or remark read from the line, e.g. "2kg atta"'),
  confidence: z.number().min(0).max(1).describe('Below 0.7 the app highlights manual review'),
});
export type KhataScanItem = z.infer<typeof KhataScanItemSchema>;

export const KhataScanResultSchema = z.object({
  entries: z.array(KhataScanItemSchema).describe('Draft entries extracted from the paper khata photo; never written to DB automatically'),
  model: z.string().describe('Gemini model or mock provider that produced the extraction'),
  cached: z.boolean().describe('True when served from cache without calling Gemini'),
  warnings: z.array(z.string()).describe('Non-fatal notices such as fallback model usage or illegible lines'),
});
export type KhataScanResult = z.infer<typeof KhataScanResultSchema>;

export const ShortlistReasonSchema = z.object({ code: z.string(), text: z.string() });
export type ShortlistReason = z.infer<typeof ShortlistReasonSchema>;

export const CreditAssessmentSchema = z.object({
  id: Id,
  merchantCustomerId: Id,
  band: z.nativeEnum(ShortlistBand),
  score: z.number().int().min(0).max(100).describe('Explainable rules only; no protected attributes'),
  reasons: z.array(ShortlistReasonSchema),
  modelVersion: z.string(),
  createdAt: IsoDateTime,
});
export type CreditAssessment = z.infer<typeof CreditAssessmentSchema>;

export const ConsentScope = {
  KHATA_SUMMARY: 'KHATA_SUMMARY',
  REPAYMENT_HISTORY: 'REPAYMENT_HISTORY',
  UPI_HISTORY: 'UPI_HISTORY',
} as const;
export type ConsentScope = (typeof ConsentScope)[keyof typeof ConsentScope];

export const ConsentRecordSchema = z.object({
  id: Id,
  customerId: Id,
  purpose: z.literal('LENDER_DATA_SHARE'),
  status: z.nativeEnum(ConsentStatus),
  scope: z.array(z.nativeEnum(ConsentScope)),
  grantedAt: IsoDateTime,
  revokedAt: IsoDateTime.nullable(),
});
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>;

export const LenderAssessmentSchema = z.object({
  id: Id,
  customerId: Id,
  consentId: Id,
  decision: z.nativeEnum(LenderDecision),
  limitPaise: PaiseOrZero.describe('0 when DECLINED or REFER'),
  reasons: z.array(z.string()),
  rulesVersion: z.string().describe('Rule set that produced the decision, e.g. simulated-lender-v1'),
  simulated: z.literal(true).describe('Always true: no real lender is called'),
  createdAt: IsoDateTime,
});
export type LenderAssessment = z.infer<typeof LenderAssessmentSchema>;

export const KFSSchema = z.object({
  lender: z.string(),
  limitPaise: PaiseAmount,
  interestFreeDays: z.number().int().min(0),
  annualRatePct: z.string().regex(/^\d+(\.\d{1,2})?$/).describe('Decimal string, e.g. "24.00"'),
  lateFeePaise: PaiseOrZero,
  processingFeePaise: PaiseOrZero,
  grievanceContact: z.string(),
  version: z.string(),
});
export type KFS = z.infer<typeof KFSSchema>;

export const CreditOfferSchema = z.object({
  id: Id,
  customerId: Id,
  lenderAssessmentId: Id,
  status: z.nativeEnum(OfferStatus),
  limitPaise: PaiseAmount,
  expiresAt: IsoDateTime,
  acceptedAt: IsoDateTime.nullable(),
  kfs: KFSSchema,
});
export type CreditOffer = z.infer<typeof CreditOfferSchema>;

export const PostpaidAccountSchema = z.object({
  id: Id,
  customerId: Id,
  status: z.nativeEnum(AccountStatus),
  limitPaise: PaiseAmount,
  availablePaise: PaiseOrZero,
  outstandingPaise: PaiseOrZero,
  dueDate: IsoDateTime.nullable(),
});
export type PostpaidAccount = z.infer<typeof PostpaidAccountSchema>;

export const PostpaidRepaymentSchema = z.object({
  id: Id,
  accountId: Id,
  clientTxnId: ClientTxnId,
  amountPaise: PaiseAmount,
  createdAt: IsoDateTime,
});
export type PostpaidRepayment = z.infer<typeof PostpaidRepaymentSchema>;

export const PaymentAttemptSchema = z.object({
  id: Id,
  accountId: Id,
  merchantId: Id,
  merchantShopName: z.string(),
  clientTxnId: ClientTxnId,
  amountPaise: PaiseAmount,
  status: z.nativeEnum(PaymentStatus),
  failureReason: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PaymentAttempt = z.infer<typeof PaymentAttemptSchema>;

export const MerchantSettlementSchema = z.object({
  id: Id,
  paymentAttemptId: Id,
  merchantId: Id,
  amountPaise: PaiseAmount,
  status: z.nativeEnum(SettlementStatus),
  settledAt: IsoDateTime.nullable(),
});
export type MerchantSettlement = z.infer<typeof MerchantSettlementSchema>;
