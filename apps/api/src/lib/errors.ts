import { ErrorCode } from '@udaan/shared';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404,
  CONFLICT: 409, VERSION_MISMATCH: 409, REQUEST_IN_PROGRESS: 409,
  IDEMPOTENCY_KEY_REUSED: 422, INSUFFICIENT_CREDIT: 422, OVERPAYMENT: 422,
  CONSENT_REQUIRED: 422, OFFER_EXPIRED: 422, INVALID_STATE_TRANSITION: 422,
  RATE_LIMITED: 429, INTERNAL: 500,
};

/** Throw this from any handler; the global error handler turns it into the shared ApiFailure shape. */
export class AppError extends Error {
  constructor(public code: ErrorCode, message: string, public details?: unknown) {
    super(message);
  }
  get status() {
    return STATUS[this.code];
  }
}
