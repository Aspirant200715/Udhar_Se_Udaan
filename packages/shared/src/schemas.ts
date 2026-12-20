import { z } from 'zod';
import { CustomerAck, EntrySource, LedgerEntryDirection, LedgerEntryType } from './enums';
import { ConsentScope } from './models';
import { ClientTxnId, Id, Otp, PaiseAmount, Phone } from './primitives';

// Request body / query schemas, meant to be used for API validation (as routes are implemented)
// and app forms, so a request the app can construct is a request the API accepts.

// ---- auth (#3) ----
export const OtpRequestBody = z.object({ phone: Phone });
export type OtpRequestBody = z.infer<typeof OtpRequestBody>;

export const OtpVerifyBody = z.object({ phone: Phone, otp: Otp });
export type OtpVerifyBody = z.infer<typeof OtpVerifyBody>;

// ---- merchants (#5) ----
export const CreateCustomerBody = z.object({
  phone: Phone,
  name: z.string().trim().min(1).max(80),
  displayName: z.string().trim().min(1).max(80).describe('What the shopkeeper calls them, e.g. "Sunita didi"'),
});
export type CreateCustomerBody = z.infer<typeof CreateCustomerBody>;

export const CustomerListQuery = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(80).optional().describe('Matches display name, name or phone'),
});
export type CustomerListQuery = z.infer<typeof CustomerListQuery>;

// ---- voice (#7) ----
/**
 * Base64 audio keeps the RN client simple. Capped below the API's 1 MB body limit so an oversized clip
 * fails validation (VALIDATION_FAILED) instead of hitting the body limit: 900,000 chars ≈ 675 KB of audio,
 * about 80 s at 64 kbps AAC.
 */
export const MAX_AUDIO_BASE64_CHARS = 900_000;
export const VoiceExtractBody = z.object({
  audioBase64: z.string().min(1).max(MAX_AUDIO_BASE64_CHARS),
  mimeType: z.enum(['audio/m4a', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/webm']),
  languageHint: z.enum(['hi-IN', 'kn-IN', 'en-IN']).optional(),
});
export type VoiceExtractBody = z.infer<typeof VoiceExtractBody>;

// ---- paper khata scan ----
/**
 * Compressed phone photo of a handwritten paper khata page. Capped below API_BODY_LIMIT_BYTES
 * so oversized images fail validation cleanly: 2,000,000 base64 chars ≈ 1.5 MB image.
 */
export const MAX_IMAGE_BASE64_CHARS = 2_000_000;
export const KhataScanBody = z.object({
  imageBase64: z.string().min(1).max(MAX_IMAGE_BASE64_CHARS),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  languageHint: z.enum(['hi-IN', 'kn-IN', 'en-IN']).optional(),
});
export type KhataScanBody = z.infer<typeof KhataScanBody>;

// ---- ledger (#5, #6) ----
/** Draft entry. Repayments use POST /v1/ledger/repayments; `direction` is required only for ADJUSTMENT. */
export const CreateLedgerEntryBody = z
  .object({
    merchantCustomerId: Id,
    clientTxnId: ClientTxnId,
    type: z.enum([LedgerEntryType.UDHAAR, LedgerEntryType.ADJUSTMENT]),
    amountPaise: PaiseAmount,
    direction: z.nativeEnum(LedgerEntryDirection).optional(),
    source: z.nativeEnum(EntrySource),
    transcript: z.string().max(2000).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.type === 'ADJUSTMENT' && !b.direction) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['direction'], message: 'ADJUSTMENT needs a direction' });
    }
    if (b.type !== 'ADJUSTMENT' && b.direction) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['direction'], message: 'Only ADJUSTMENT entries take a direction' });
    }
  });
export type CreateLedgerEntryBody = z.infer<typeof CreateLedgerEntryBody>;

export const ReverseEntryBody = z.object({
  clientTxnId: ClientTxnId,
  reason: z.string().trim().min(3).max(300),
});
export type ReverseEntryBody = z.infer<typeof ReverseEntryBody>;

export const RecordRepaymentBody = z.object({
  merchantCustomerId: Id,
  clientTxnId: ClientTxnId,
  amountPaise: PaiseAmount,
  source: z.nativeEnum(EntrySource),
  transcript: z.string().max(2000).optional(),
});
export type RecordRepaymentBody = z.infer<typeof RecordRepaymentBody>;

export const AckEntryBody = z
  .object({
    ack: z.enum([CustomerAck.ACKNOWLEDGED, CustomerAck.DISPUTED]),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((b) => b.ack !== 'DISPUTED' || !!b.reason, { path: ['reason'], message: 'Say why you dispute the entry' });
export type AckEntryBody = z.infer<typeof AckEntryBody>;

export const KhataParams = z.object({ merchantCustomerId: Id });

// ---- consent and lender (#11) ----
export const GrantConsentBody = z.object({
  purpose: z.literal('LENDER_DATA_SHARE'),
  scope: z.array(z.nativeEnum(ConsentScope)).min(1).refine((s) => new Set(s).size === s.length, 'Scopes must be unique'),
  otp: Otp,
});
export type GrantConsentBody = z.infer<typeof GrantConsentBody>;

export const RequestAssessmentBody = z.object({ consentId: Id });
export type RequestAssessmentBody = z.infer<typeof RequestAssessmentBody>;

// ---- credit (#12) ----
/** The customer accepts the exact KFS version they were shown. */
export const AcceptOfferBody = z.object({ kfsVersion: z.string().min(1) });
export type AcceptOfferBody = z.infer<typeof AcceptOfferBody>;

export const PostpaidRepaymentBody = z.object({ clientTxnId: ClientTxnId, amountPaise: PaiseAmount });
export type PostpaidRepaymentBody = z.infer<typeof PostpaidRepaymentBody>;

// ---- payments (#13) ----
export const CreatePaymentBody = z.object({
  merchantQr: z.string().min(1).max(500).describe('Payload scanned from the shop QR'),
  amountPaise: PaiseAmount,
  clientTxnId: ClientTxnId,
});
export type CreatePaymentBody = z.infer<typeof CreatePaymentBody>;
