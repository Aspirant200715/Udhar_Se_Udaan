import { z } from 'zod';

// Response envelope and error contract shared by api and mobile. See docs/openapi.yaml.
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
  VOICE_PROVIDER_UNAVAILABLE: 'VOICE_PROVIDER_UNAVAILABLE',
  KHATA_SCAN_UNAVAILABLE: 'KHATA_SCAN_UNAVAILABLE',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  INTERNAL: 'INTERNAL',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** HTTP status for each error code. The API's error handler and the OpenAPI spec both read this. */
export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404,
  CONFLICT: 409, VERSION_MISMATCH: 409, REQUEST_IN_PROGRESS: 409,
  IDEMPOTENCY_KEY_REUSED: 422, INSUFFICIENT_CREDIT: 422, OVERPAYMENT: 422,
  CONSENT_REQUIRED: 422, OFFER_EXPIRED: 422, INVALID_STATE_TRANSITION: 422,
  PAYLOAD_TOO_LARGE: 413, UNSUPPORTED_MEDIA_TYPE: 415, RATE_LIMITED: 429,
  VOICE_PROVIDER_UNAVAILABLE: 503, KHATA_SCAN_UNAVAILABLE: 503, INTERNAL: 500,
};

/**
 * Required on every POST that creates a financial record (see `idempotent` in routes.ts).
 * Generated on the client, reused on retry. State-transition POSTs (confirm, ack, revoke, settle)
 * don't take it: they are idempotent through a status check or unique constraint instead.
 */
/** Max request body the API accepts (Fastify bodyLimit). */
export const API_BODY_LIMIT_BYTES = 2_500_000;

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
export const REQUEST_ID_HEADER = 'X-Request-Id';

export const ApiErrorSchema = z.object({
  code: z.nativeEnum(ErrorCode),
  message: z.string(),
  details: z.unknown().optional(),
});
export const ApiFailureSchema = z.object({ ok: z.literal(false), error: ApiErrorSchema, requestId: z.string() });
export const apiSuccess = <T extends z.ZodTypeAny>(data: T) =>
  z.object({ ok: z.literal(true), data, requestId: z.string() });
