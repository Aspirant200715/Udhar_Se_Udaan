// Response envelope and error contract shared by api and mobile. See docs/API.md.
export type ApiSuccess<T> = { ok: true; data: T; requestId: string };
export type ApiFailure = { ok: false; error: ApiError; requestId: string };
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export type ApiError = { code: ErrorCode; message: string; details?: unknown };

export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  VERSION_MISMATCH: 'VERSION_MISMATCH',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  REQUEST_IN_PROGRESS: 'REQUEST_IN_PROGRESS',
  INSUFFICIENT_CREDIT: 'INSUFFICIENT_CREDIT',
  OVERPAYMENT: 'OVERPAYMENT',
  CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  OFFER_EXPIRED: 'OFFER_EXPIRED',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Header every money-moving POST must carry. Generated on the client, reused on retry. */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
export const REQUEST_ID_HEADER = 'X-Request-Id';
