import { z } from 'zod';
import { ErrorCode } from './api';
import { ShortlistBand } from './enums';
import {
  ConsentRecordSchema, CreditAssessmentSchema, CreditOfferSchema, KhataScanResultSchema, LedgerEntrySchema, LenderAssessmentSchema,
  MerchantCustomerSchema, MerchantSchema, MerchantSettlementSchema, PaymentAttemptSchema, PostpaidAccountSchema,
  PostpaidRepaymentSchema, RepaymentAllocationSchema, ShortlistReasonSchema, UserSchema, VoiceExtractionSchema,
} from './models';
import { Id, IdParams, IsoDateTime, PageQuery, PaiseOrZero, page } from './primitives';
import {
  AcceptOfferBody, AckEntryBody, CreateCustomerBody, CreateLedgerEntryBody, CreatePaymentBody, CustomerListQuery,
  GrantConsentBody, KhataParams, KhataScanBody, OtpRequestBody, OtpVerifyBody, PostpaidRepaymentBody, RecordRepaymentBody,
  RequestAssessmentBody, ReverseEntryBody, VoiceExtractBody,
} from './schemas';

// The API contract as data. docs/openapi.yaml is generated from this table (CI checks it is fresh).
// The API route modules are still stubs; when #3, #5 and later issues implement them they should
// validate with these schemas so the server and the spec stay in step.

export type Caller = 'public' | 'merchant' | 'customer' | 'merchant_or_customer' | 'admin' | 'internal';
export type Owner = 'Aspirant200715' | 'Karthikeya63056';

export type RouteDef = {
  method: 'GET' | 'POST';
  /** Fastify-style path, e.g. /v1/ledger/entries/:id/confirm */
  path: string;
  summary: string;
  owner: Owner;
  issue: number;
  caller: Caller;
  /** Requires the Idempotency-Key header; a retry with the same key replays the first response. */
  idempotent: boolean;
  /** Overrides the generic caller text in the spec when access needs more detail. */
  access?: string;
  params?: z.AnyZodObject;
  query?: z.AnyZodObject;
  body?: z.ZodTypeAny;
  /** Shape of `data` in the success envelope. */
  response: z.ZodTypeAny;
  /** Business errors on top of the defaults every route of this kind can return. */
  errors?: ErrorCode[];
};

// ---- composite responses ----
export const OtpRequestResponse = z.object({
  expiresAt: IsoDateTime,
  resendAfterSeconds: z.number().int().positive(),
});
export const AuthSession = z.object({
  token: z.string().describe('JWT, send as Authorization: Bearer <token>'),
  expiresAt: IsoDateTime,
  user: UserSchema,
  merchantId: Id.nullable(),
  customerId: Id.nullable(),
});
export type OtpRequestResult = z.infer<typeof OtpRequestResponse>;
export type AuthSessionData = z.infer<typeof AuthSession>;

export const MerchantMe = z.object({
  merchant: MerchantSchema,
  totals: z.object({
    customerCount: z.number().int().min(0),
    outstandingPaise: PaiseOrZero,
    lateCustomerCount: z.number().int().min(0),
    pendingDraftCount: z.number().int().min(0),
  }),
});
export const BalanceAfter = { outstandingPaise: PaiseOrZero.describe('Khata balance after this change, from the server') };
export const ConfirmResult = z.object({ entry: LedgerEntrySchema, ...BalanceAfter });
export const ReverseResult = z.object({ reversed: LedgerEntrySchema, counterEntry: LedgerEntrySchema, ...BalanceAfter });
export const RepaymentResult = z.object({
  entry: LedgerEntrySchema,
  allocations: z.array(RepaymentAllocationSchema).describe('Eligible udhaar or increase-adjustment debt paid, oldest first; udhaarEntryId is the legacy target field name'),
  ...BalanceAfter,
});
export const KhataDetail = z.object({
  khata: MerchantCustomerSchema,
  shopName: z.string(),
  entries: z.array(LedgerEntrySchema.extend({ allocations: z.array(RepaymentAllocationSchema) })),
  nextCursor: z.string().nullable(),
});
export const MyKhata = z.object({
  merchantCustomerId: Id,
  merchantId: Id,
  shopName: z.string(),
  outstandingPaise: PaiseOrZero,
  lastEntryAt: IsoDateTime.nullable(),
  pendingAckCount: z.number().int().min(0).describe('Entries waiting for the customer to acknowledge or dispute'),
});
export const ShortlistResponse = z.object({
  insights: z.object({
    stuckPaise: PaiseOrZero.describe('Total udhaar outstanding across all khatas'),
    lateCustomerCount: z.number().int().min(0),
    onTimeSharePct: z.number().int().min(0).max(100),
  }),
  items: z.array(z.object({ khata: MerchantCustomerSchema, assessment: CreditAssessmentSchema })),
});
export const ConsistencyReport = z.object({
  checkedKhatas: z.number().int().min(0),
  checkedAccounts: z.number().int().min(0),
  drift: z.array(
    z.object({
      entityType: z.enum(['MerchantCustomer', 'PostpaidAccount']),
      entityId: Id,
      field: z.string(),
      cachedPaise: z.number().int(),
      computedPaise: z.number().int(),
    }),
  ),
});
export const AcceptOfferResult = z.object({ offer: CreditOfferSchema, account: PostpaidAccountSchema });
export const PostpaidRepaymentResult = z.object({ repayment: PostpaidRepaymentSchema, account: PostpaidAccountSchema });
export const PaymentWithSettlement = z.object({ payment: PaymentAttemptSchema, settlement: MerchantSettlementSchema.nullable() });
export const MyInvitation = z.array(z.object({
  merchantCustomerId: Id,
  shopName: z.string(),
  band: z.nativeEnum(ShortlistBand),
  reasons: z.array(ShortlistReasonSchema).describe('Why, in plain words; never an approval'),
  modelVersion: z.string(),
}).describe('Computed on read; nothing is stored'));
export const PayeeQuery = z.object({ qr: z.string().trim().min(1).max(500).describe('Payload scanned from the shop QR') });
export const Payee = z.object({ merchantId: Id, shopName: z.string() });
export const PostpaidHistory = z.object({
  payments: z.array(PaymentAttemptSchema).describe('Newest first, at most 50'),
  repayments: z.array(PostpaidRepaymentSchema).describe('Newest first, at most 50'),
});

// Response types for clients, inferred from the schemas above.
export type MyKhataData = z.infer<typeof MyKhata>;
export type KhataDetailData = z.infer<typeof KhataDetail>;
export type MyInvitationData = z.infer<typeof MyInvitation>;
export type PayeeData = z.infer<typeof Payee>;
export type PostpaidHistoryData = z.infer<typeof PostpaidHistory>;
export type AcceptOfferData = z.infer<typeof AcceptOfferResult>;
export type PostpaidRepaymentData = z.infer<typeof PostpaidRepaymentResult>;
export type PaymentWithSettlementData = z.infer<typeof PaymentWithSettlement>;

const A: Owner = 'Aspirant200715';
const K: Owner = 'Karthikeya63056';

export const ROUTES: RouteDef[] = [
  // auth (#3)
  { method: 'POST', path: '/v1/auth/otp/request', summary: 'Send a simulated OTP', owner: A, issue: 3, caller: 'public', idempotent: false, body: OtpRequestBody, response: OtpRequestResponse, errors: ['RATE_LIMITED'] },
  { method: 'POST', path: '/v1/auth/otp/verify', summary: 'Verify OTP and get a JWT', owner: A, issue: 3, caller: 'public', idempotent: false, body: OtpVerifyBody, response: AuthSession, errors: ['UNAUTHENTICATED', 'RATE_LIMITED'] },

  // merchants (#5)
  { method: 'GET', path: '/v1/merchants/me', summary: 'Merchant profile and dashboard totals', owner: K, issue: 5, caller: 'merchant', idempotent: false, response: MerchantMe },
  { method: 'GET', path: '/v1/merchants/me/customers', summary: 'Khata list with outstanding balances', owner: K, issue: 5, caller: 'merchant', idempotent: false, query: CustomerListQuery, response: page(MerchantCustomerSchema) },
  { method: 'POST', path: '/v1/merchants/me/customers', summary: 'Create or link a customer by phone', owner: K, issue: 5, caller: 'merchant', idempotent: true, body: CreateCustomerBody, response: MerchantCustomerSchema, errors: ['CONFLICT'] },

  // voice (#7)
  { method: 'POST', path: '/v1/voice/extract', summary: 'Audio to a draft extraction (no DB write)', owner: K, issue: 7, caller: 'merchant', idempotent: false, body: VoiceExtractBody, response: VoiceExtractionSchema, errors: ['RATE_LIMITED', 'VOICE_PROVIDER_UNAVAILABLE'] },

  // paper khata scan (Gemini Vision)
  { method: 'POST', path: '/v1/scan/khata', summary: 'Paper khata photo to draft ledger entries (no DB write)', owner: K, issue: 25, caller: 'merchant', idempotent: false, body: KhataScanBody, response: KhataScanResultSchema, errors: ['RATE_LIMITED', 'KHATA_SCAN_UNAVAILABLE'] },

  // ledger (#5, #6)
  { method: 'POST', path: '/v1/ledger/entries', summary: 'Create a draft entry (PENDING_CONFIRMATION)', owner: K, issue: 5, caller: 'merchant', idempotent: true, body: CreateLedgerEntryBody, response: LedgerEntrySchema, errors: ['NOT_FOUND', 'CONFLICT'] },
  { method: 'POST', path: '/v1/ledger/entries/:id/confirm', summary: 'Confirm a draft; updates the balance once', owner: K, issue: 5, caller: 'merchant', idempotent: false, params: IdParams, response: ConfirmResult, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION', 'VERSION_MISMATCH', 'OVERPAYMENT', 'CONFLICT'] },
  { method: 'POST', path: '/v1/ledger/entries/:id/discard', summary: 'Discard an unconfirmed draft without changing the balance', owner: K, issue: 23, caller: 'merchant', idempotent: false, params: IdParams, response: LedgerEntrySchema, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
  { method: 'POST', path: '/v1/ledger/entries/:id/reverse', summary: 'Reverse a confirmed entry with a linked counter entry', owner: K, issue: 5, caller: 'merchant', idempotent: true, params: IdParams, body: ReverseEntryBody, response: ReverseResult, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION', 'CONFLICT', 'OVERPAYMENT'] },
  { method: 'POST', path: '/v1/ledger/repayments', summary: 'Record a full or partial repayment', owner: K, issue: 6, caller: 'merchant', idempotent: true, body: RecordRepaymentBody, response: RepaymentResult, errors: ['NOT_FOUND', 'OVERPAYMENT', 'CONFLICT'] },
  { method: 'GET', path: '/v1/ledger/khata/:merchantCustomerId', summary: 'Khata history with repayment allocations', owner: K, issue: 5, caller: 'merchant_or_customer', access: 'Merchant JWT for its own khatas, or customer JWT for their own khatas.', idempotent: false, params: KhataParams, query: PageQuery, response: KhataDetail, errors: ['NOT_FOUND'] },
  { method: 'POST', path: '/v1/ledger/entries/:id/ack', summary: 'Customer acknowledges or disputes an entry', owner: K, issue: 5, caller: 'customer', idempotent: false, params: IdParams, body: AckEntryBody, response: LedgerEntrySchema, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
  { method: 'GET', path: '/v1/ledger/my-khatas', summary: "All of the customer's khatas", owner: K, issue: 5, caller: 'customer', idempotent: false, response: z.array(MyKhata) },
  { method: 'GET', path: '/v1/ledger/consistency', summary: 'Recompute cached balances and report drift', owner: K, issue: 6, caller: 'admin', idempotent: false, response: ConsistencyReport },

  // intelligence (#10)
  { method: 'GET', path: '/v1/intelligence/shortlist', summary: 'AI shortlist with reasons (not a lender decision)', owner: K, issue: 10, caller: 'merchant', idempotent: false, response: ShortlistResponse },
  { method: 'GET', path: '/v1/intelligence/my-invitation', summary: "Customer's own shortlist reasons per shop, for the credit invitation (not approval)", owner: A, issue: 14, caller: 'customer', idempotent: false, response: MyInvitation },

  // consent and lender (#11)
  { method: 'GET', path: '/v1/consent', summary: "Customer's consent history", owner: A, issue: 11, caller: 'customer', idempotent: false, response: z.array(ConsentRecordSchema) },
  { method: 'POST', path: '/v1/consent', summary: 'Grant LENDER_DATA_SHARE consent after OTP', owner: A, issue: 11, caller: 'customer', idempotent: true, body: GrantConsentBody, response: ConsentRecordSchema, errors: ['UNAUTHENTICATED'] },
  { method: 'POST', path: '/v1/consent/:id/revoke', summary: 'Revoke consent with immediate effect', owner: A, issue: 11, caller: 'customer', idempotent: false, params: IdParams, response: ConsentRecordSchema, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
  { method: 'POST', path: '/v1/consent/assessments', summary: 'Run the simulated lender assessment', owner: A, issue: 11, caller: 'customer', idempotent: true, body: RequestAssessmentBody, response: LenderAssessmentSchema, errors: ['NOT_FOUND', 'CONSENT_REQUIRED'] },

  // credit (#12)
  { method: 'GET', path: '/v1/credit/offers', summary: 'Offers with their KFS', owner: A, issue: 12, caller: 'customer', idempotent: false, response: z.array(CreditOfferSchema) },
  { method: 'POST', path: '/v1/credit/offers/:id/accept', summary: 'Accept an offer and activate the Postpaid account', owner: A, issue: 12, caller: 'customer', idempotent: true, params: IdParams, body: AcceptOfferBody, response: AcceptOfferResult, errors: ['NOT_FOUND', 'OFFER_EXPIRED', 'INVALID_STATE_TRANSITION', 'CONFLICT'] },
  { method: 'GET', path: '/v1/credit/account', summary: 'Postpaid limit, available, outstanding, due date', owner: A, issue: 12, caller: 'customer', idempotent: false, response: PostpaidAccountSchema, errors: ['NOT_FOUND'] },
  { method: 'POST', path: '/v1/credit/account/repayments', summary: 'Repay the Postpaid balance', owner: A, issue: 13, caller: 'customer', idempotent: true, body: PostpaidRepaymentBody, response: PostpaidRepaymentResult, errors: ['NOT_FOUND', 'OVERPAYMENT'] },
  { method: 'GET', path: '/v1/credit/account/history', summary: 'Postpaid purchases and repayments, newest first', owner: A, issue: 14, caller: 'customer', idempotent: false, response: PostpaidHistory, errors: ['NOT_FOUND'] },

  // payments (#13)
  { method: 'POST', path: '/v1/payments', summary: 'Pay a merchant QR from the Postpaid line (insufficient credit is a stored FAILED payment, not an error)', owner: A, issue: 13, caller: 'customer', idempotent: true, body: CreatePaymentBody, response: PaymentAttemptSchema, errors: ['NOT_FOUND'] },
  { method: 'GET', path: '/v1/payments/payee', summary: 'Resolve a shop QR to the verified shop name before paying', owner: A, issue: 14, caller: 'customer', idempotent: false, query: PayeeQuery, response: Payee, errors: ['NOT_FOUND'] },
  { method: 'GET', path: '/v1/payments/:id', summary: 'Payment status, used to reconcile after a timeout', owner: A, issue: 13, caller: 'merchant_or_customer', access: 'Customer JWT for payments they made, or merchant JWT for payments they received.', idempotent: false, params: IdParams, response: PaymentWithSettlement, errors: ['NOT_FOUND'] },
  { method: 'POST', path: '/v1/payments/:id/settle', summary: 'Simulated merchant settlement (duplicate calls are no-ops)', owner: A, issue: 13, caller: 'internal', idempotent: false, params: IdParams, response: MerchantSettlementSchema, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
  { method: 'POST', path: '/v1/payments/:id/reverse', summary: 'Void an authorized payment and release the credit (duplicate calls are no-ops)', owner: A, issue: 13, caller: 'internal', idempotent: false, params: IdParams, response: PaymentAttemptSchema, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
  { method: 'GET', path: '/v1/merchants/me/payments', summary: 'Postpaid payments received and their settlement', owner: A, issue: 13, caller: 'merchant', idempotent: false, query: PageQuery, response: page(PaymentWithSettlement) },
];

/** Errors every route of a given kind can return, added to its own `errors`. */
export function routeErrors(r: RouteDef): ErrorCode[] {
  const codes = new Set<ErrorCode>(r.errors ?? []);
  if (r.body || r.query || r.params || r.idempotent) codes.add('VALIDATION_FAILED');
  if (r.body) {
    codes.add('PAYLOAD_TOO_LARGE');
    codes.add('UNSUPPORTED_MEDIA_TYPE');
  }
  if (r.caller !== 'public') {
    codes.add('UNAUTHENTICATED');
    codes.add('FORBIDDEN');
  }
  if (r.idempotent) {
    codes.add('IDEMPOTENCY_KEY_REUSED');
    codes.add('REQUEST_IN_PROGRESS');
  }
  codes.add('INTERNAL');
  return [...codes];
}
