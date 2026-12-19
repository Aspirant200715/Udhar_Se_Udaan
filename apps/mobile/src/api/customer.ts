import type {
  AcceptOfferData, ConsentRecord, CreditOffer, KhataDetailData, LedgerEntry, LenderAssessment, MyInvitationData, MyKhataData,
  PayeeData, PaymentAttempt, PaymentWithSettlementData, PostpaidAccount, PostpaidHistoryData, PostpaidRepaymentData,
} from '@udaan/shared';
import { api } from './client';

// Typed wrappers for the customer screens. Every call returns the ApiResponse envelope; none throws.
const PAY_TIMEOUT_MS = 15_000;

export const customerApi = {
  myKhatas: () => api<MyKhataData[]>('/v1/ledger/my-khatas'),
  khata: (id: string, cursor?: string) =>
    api<KhataDetailData>(`/v1/ledger/khata/${id}?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  ack: (entryId: string, ack: 'ACKNOWLEDGED' | 'DISPUTED', reason?: string) =>
    api<LedgerEntry>(`/v1/ledger/entries/${entryId}/ack`, { method: 'POST', body: { ack, ...(reason ? { reason } : {}) } }),

  invitation: () => api<MyInvitationData>('/v1/intelligence/my-invitation'),
  requestOtp: (phone: string) => api<{ expiresAt: string }>('/v1/auth/otp/request', { method: 'POST', body: { phone } }),
  consents: () => api<ConsentRecord[]>('/v1/consent'),
  grantConsent: (scope: string[], otp: string, idempotencyKey: string, token?: string | null) =>
    api<ConsentRecord>('/v1/consent', { method: 'POST', body: { purpose: 'LENDER_DATA_SHARE', scope, otp }, idempotencyKey, token }),
  revokeConsent: (id: string) => api<ConsentRecord>(`/v1/consent/${id}/revoke`, { method: 'POST' }),
  assess: (consentId: string, idempotencyKey: string, token?: string | null) =>
    api<LenderAssessment>('/v1/consent/assessments', { method: 'POST', body: { consentId }, idempotencyKey, token }),

  offers: () => api<CreditOffer[]>('/v1/credit/offers'),
  accept: (offerId: string, kfsVersion: string, idempotencyKey: string, token?: string | null) =>
    api<AcceptOfferData>(`/v1/credit/offers/${offerId}/accept`, { method: 'POST', body: { kfsVersion }, idempotencyKey, token }),
  account: () => api<PostpaidAccount>('/v1/credit/account'),
  history: () => api<PostpaidHistoryData>('/v1/credit/account/history'),
  repay: (amountPaise: number, clientTxnId: string, idempotencyKey: string, token?: string | null) =>
    api<PostpaidRepaymentData>('/v1/credit/account/repayments', {
      method: 'POST', body: { amountPaise, clientTxnId }, idempotencyKey, timeoutMs: PAY_TIMEOUT_MS, token,
    }),
  pay: (merchantQr: string, amountPaise: number, clientTxnId: string, idempotencyKey: string, token?: string | null) =>
    api<PaymentAttempt>('/v1/payments', {
      method: 'POST', body: { merchantQr, amountPaise, clientTxnId }, idempotencyKey, timeoutMs: PAY_TIMEOUT_MS, token,
    }),
  payee: (qr: string) => api<PayeeData>(`/v1/payments/payee?qr=${encodeURIComponent(qr)}`),
  payment: (id: string) => api<PaymentWithSettlementData>(`/v1/payments/${id}`),
};
