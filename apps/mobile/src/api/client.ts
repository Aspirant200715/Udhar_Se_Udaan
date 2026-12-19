import { IDEMPOTENCY_HEADER, REQUEST_ID_HEADER, type ApiResponse } from '@udaan/shared';

const BASE = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';
let token: string | null = null;
export const setToken = (t: string | null) => { token = t; };

let unauthenticatedListener: (() => void) | null = null;
/** Called when the server rejects the current session (expired or revoked), so the app can log out. */
export const onUnauthenticated = (cb: (() => void) | null) => { unauthenticatedListener = cb; };

const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

/**
 * Every call returns the shared ApiResponse envelope; it never throws on API errors.
 * Pass `idempotencyKey` for money-moving POSTs and REUSE the same key when retrying,
 * otherwise a retry can create a second record.
 */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotencyKey?: string } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', [REQUEST_ID_HEADER]: uuid() };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.idempotencyKey) headers[IDEMPOTENCY_HEADER] = init.idempotencyKey;
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    const json = (await res.json()) as ApiResponse<T>;
    if (!json.ok && json.error.code === 'UNAUTHENTICATED' && headers.Authorization) unauthenticatedListener?.();
    return json;
  } catch {
    // Network failure: the request may or may not have reached the server. Retry with the same key.
    return { ok: false, error: { code: 'INTERNAL', message: 'Network error, will retry' }, requestId: headers[REQUEST_ID_HEADER]! };
  }
}

export const newClientTxnId = uuid;
