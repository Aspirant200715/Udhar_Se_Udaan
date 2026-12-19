import { ERROR_HTTP_STATUS, type ErrorCode } from '@udaan/shared';

/** Throw this from any handler; the global error handler turns it into the shared ApiFailure shape. */
export class AppError extends Error {
  constructor(public code: ErrorCode, message: string, public details?: unknown) {
    super(message);
  }
  get status() {
    return ERROR_HTTP_STATUS[this.code];
  }
}
