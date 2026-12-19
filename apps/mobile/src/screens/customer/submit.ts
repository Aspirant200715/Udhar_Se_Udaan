import type { ApiResponse } from '@udaan/shared';

// Money-moving writes keep one idempotency key (and clientTxnId) per attempt. When the outcome is
// uncertain (timeout, network, in-progress), the same request is sent again: the server replays the
// committed result instead of charging twice. A caller that lost the response has no payment id to
// look up, so resending with the same key is the reconciliation step.
const UNCERTAIN = new Set(['INTERNAL', 'REQUEST_IN_PROGRESS', 'RATE_LIMITED']);

export type SubmitOutcome<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'rejected'; code: string; message: string }
  | { kind: 'uncertain'; message: string };

export async function submitWithRetry<T>(
  send: () => Promise<ApiResponse<T>>,
  opts: {
    attempts?: number;
    wait?: (ms: number) => Promise<void>;
    onRetry?: (attempt: number) => void;
    /** False once the session that started this write has ended: stop sending. */
    isCurrent?: () => boolean;
  } = {},
): Promise<SubmitOutcome<T>> {
  const attempts = opts.attempts ?? 4;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let last = 'We could not reach the server.';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (opts.isCurrent && !opts.isCurrent()) return { kind: 'uncertain', message: 'You signed out before this finished. Sign in again to check it.' };
    const res = await send();
    if (res.ok) return { kind: 'ok', data: res.data };
    if (!UNCERTAIN.has(res.error.code)) return { kind: 'rejected', code: res.error.code, message: res.error.message };
    last = res.error.message;
    if (attempt < attempts) {
      opts.onRetry?.(attempt);
      await wait(1000 * 2 ** (attempt - 1));
    }
  }
  return { kind: 'uncertain', message: last };
}

/** One logical write: the same key and clientTxnId until it succeeds or is rejected. */
export type Attempt = { idempotencyKey: string; clientTxnId: string };

/** Binds a write to the session that starts it: its token is used for every resend, and resends stop after logout. */
export function bindSession(getToken: () => string | null) {
  const token = getToken();
  return { token, isCurrent: () => token !== null && getToken() === token };
}
