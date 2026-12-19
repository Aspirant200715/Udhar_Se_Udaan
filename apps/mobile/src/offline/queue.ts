import { SyncState, type MerchantCustomer } from '@udaan/shared';
import { api } from '../api/client';
import { offlineSqliteStore, type OfflineSqliteStore } from './sqlite-store';
import type { OfflineOperation, SyncSummary } from './types';

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 60_000;
const MAX_RETRYABLE_ATTEMPTS = 8;

export function retryDelayMs(attempt: number, random = Math.random): number {
  const cap = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1));
  return Math.floor(cap * (0.5 + random() * 0.5));
}

export async function syncPendingOperations(
  merchantId: string,
  now = Date.now(),
  dependencies: {
    store?: Pick<OfflineSqliteStore, 'listOperations' | 'getLocalCustomer' | 'failOperation' | 'beginAttempt' | 'resolveLocalCustomer' | 'saveServerEntryId' | 'completeOperation'>;
    send?: typeof send;
    random?: () => number;
  } = {},
): Promise<SyncSummary> {
  const store = dependencies.store ?? offlineSqliteStore;
  const sendOperation = dependencies.send ?? send;
  const random = dependencies.random ?? Math.random;
  let syncedCount = 0;
  const operations = await store.listOperations(merchantId);

  for (const candidate of operations) {
    if (candidate.state !== SyncState.PENDING) continue;
    if (candidate.nextAttemptAt > now) break;
    if (candidate.serverEntryId) {
      await store.completeOperation(candidate);
      syncedCount += 1;
      continue;
    }

    // A ledger write for a locally-created customer must wait for that customer's server ID.
    let operation = candidate;
    if (candidate.localCustomerId) {
      const customer = await store.getLocalCustomer(candidate.localCustomerId, merchantId);
      if (!customer) {
        await store.failOperation(
          candidate, SyncState.CONFLICTED, candidate.attempts, 0,
          'LOCAL_CUSTOMER_MISSING', 'The locally created customer could not be found.',
        );
        continue;
      }
      if (!customer.serverId) {
        if (customer.state === SyncState.FAILED || customer.state === SyncState.CONFLICTED) {
          await store.failOperation(
            candidate, SyncState.CONFLICTED, candidate.attempts, 0,
            'CUSTOMER_NOT_SYNCED', 'Retry or fix the customer before syncing this entry.',
          );
        }
        break;
      }
      operation = { ...candidate, merchantCustomerId: customer.serverId };
    }

    await store.beginAttempt(operation.id);
    operation = { ...operation, attempts: operation.attempts + 1 };
    const result = await sendOperation(operation);
    if (result.ok && result.kind === 'customer') {
      await store.resolveLocalCustomer(
        operation.localCustomerId!,
        merchantId,
        result.customer,
      );
      syncedCount += 1;
      continue;
    }
    if (result.ok && result.kind === 'entry') {
      // Persist the returned server id before removal so restart can finalize locally
      // without replaying a write whose success was already observed.
      await store.saveServerEntryId(operation.id, result.entryId);
      await store.completeOperation(operation);
      syncedCount += 1;
      continue;
    }

    const isTransient = result.code === 'INTERNAL'
      || result.code === 'REQUEST_IN_PROGRESS'
      || result.code === 'VOICE_PROVIDER_UNAVAILABLE'
      || result.code === 'RATE_LIMITED';
    const state = isTransient && operation.attempts < MAX_RETRYABLE_ATTEMPTS
      ? SyncState.PENDING
      : result.code === 'CONFLICT' || result.code === 'NOT_FOUND'
        ? SyncState.CONFLICTED
        : SyncState.FAILED;
    const retryAt = state === SyncState.PENDING
      ? now + retryDelayMs(operation.attempts, random)
      : 0;
    await store.failOperation(
      operation, state, operation.attempts, retryAt, result.code, result.message,
    );
    if (state !== SyncState.PENDING) continue;
    break;
  }

  const remaining = await store.listOperations(merchantId);
  const next = remaining
    .filter((operation) => operation.state === SyncState.PENDING)
    .map((operation) => operation.nextAttemptAt);
  return {
    syncedCount,
    nextAttemptAt: next.length ? Math.min(...next) : null,
  };
}

type SendResult =
  | { ok: true; kind: 'customer'; customer: MerchantCustomer }
  | { ok: true; kind: 'entry'; entryId: string }
  | { ok: false; code: string; message: string };

async function send(operation: OfflineOperation): Promise<SendResult> {
  if (operation.kind === 'CUSTOMER') {
    const response = await api<MerchantCustomer>('/v1/merchants/me/customers', {
      method: 'POST',
      idempotencyKey: operation.idempotencyKey,
      body: operation.payload,
    });
    return response.ok
      ? { ok: true, kind: 'customer', customer: response.data }
      : { ok: false, code: response.error.code, message: response.error.message };
  }

  if (!operation.merchantCustomerId) {
    return { ok: false, code: 'CUSTOMER_NOT_SYNCED', message: 'Customer is not synced yet.' };
  }
  const payload = operation.payload as {
    type: 'UDHAAR' | 'REPAYMENT';
    amountPaise: number;
    source: 'VOICE' | 'MANUAL';
    transcript?: string;
  };
  if (payload.type === 'REPAYMENT') {
    const response = await api<{ entry: { id: string } }>('/v1/ledger/repayments', {
      method: 'POST',
      idempotencyKey: operation.idempotencyKey,
      body: {
        merchantCustomerId: operation.merchantCustomerId,
        clientTxnId: operation.clientTxnId,
        amountPaise: payload.amountPaise,
        source: payload.source,
        ...(payload.transcript ? { transcript: payload.transcript } : {}),
      },
    });
    return response.ok
      ? { ok: true, kind: 'entry', entryId: response.data.entry.id }
      : { ok: false, code: response.error.code, message: response.error.message };
  }

  const draft = await api<{ id: string }>('/v1/ledger/entries', {
    method: 'POST',
    idempotencyKey: operation.idempotencyKey,
    body: {
      merchantCustomerId: operation.merchantCustomerId,
      clientTxnId: operation.clientTxnId,
      type: 'UDHAAR',
      amountPaise: payload.amountPaise,
      source: payload.source,
      ...(payload.transcript ? { transcript: payload.transcript } : {}),
    },
  });
  if (!draft.ok) {
    return { ok: false, code: draft.error.code, message: draft.error.message };
  }
  const confirmed = await api(`/v1/ledger/entries/${draft.data.id}/confirm`, { method: 'POST' });
  return confirmed.ok
    ? { ok: true, kind: 'entry', entryId: draft.data.id }
    : { ok: false, code: confirmed.error.code, message: confirmed.error.message };
}
