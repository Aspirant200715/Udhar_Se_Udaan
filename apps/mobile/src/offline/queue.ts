import { SyncState, type MerchantCustomer } from '@udaan/shared';
import { api as rawApi, currentToken } from '../api/client';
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
  ownerUserId: string,
  now = Date.now(),
  dependencies: {
    store?: Pick<OfflineSqliteStore, 'listOperations' | 'getLocalCustomer' | 'failOperation' | 'beginAttempt' | 'resolveLocalCustomer' | 'saveServerEntryId' | 'saveDraftEntryId' | 'completeOperation'>;
    send?: typeof send;
    random?: () => number;
  } = {},
): Promise<SyncSummary> {
  const store = dependencies.store ?? offlineSqliteStore;
  const sendOperation = dependencies.send ?? send;
  const random = dependencies.random ?? Math.random;
  let syncedCount = 0;
  const syncedOperations: SyncSummary['syncedOperations'] = [];
  const operations = await store.listOperations(ownerUserId);

  // Bound to the login that started this sync: after logout or a user switch, stop sending.
  const token = currentToken();
  for (const candidate of operations) {
    if (!token || currentToken() !== token) break;
    if (candidate.state !== SyncState.PENDING) continue;
    if (candidate.nextAttemptAt > now) break;
    if (candidate.serverEntryId) {
      await store.completeOperation(candidate);
      syncedCount += 1;
      syncedOperations.push({ id: candidate.id, kind: candidate.kind, customerName: candidate.customerName });
      continue;
    }

    // A ledger write for a locally-created customer must wait for that customer's server ID.
    let operation = candidate;
    // (Not the CUSTOMER operation itself: it is what creates that server ID.)
    if (candidate.kind !== 'CUSTOMER' && candidate.localCustomerId) {
      const customer = await store.getLocalCustomer(candidate.localCustomerId, ownerUserId);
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
    const result = await sendOperation(operation, store, token);
    if (result.ok && result.kind === 'customer') {
      await store.resolveLocalCustomer(
        operation.localCustomerId!,
        ownerUserId,
        result.customer,
      );
      syncedCount += 1;
      syncedOperations.push({ id: operation.id, kind: operation.kind, customerName: operation.customerName });
      continue;
    }
    if (result.ok && result.kind === 'entry') {
      // Persist the returned server id before removal so restart can finalize locally
      // without replaying a write whose success was already observed.
      await store.saveServerEntryId(operation.id, result.entryId);
      await store.completeOperation(operation);
      syncedCount += 1;
      syncedOperations.push({ id: operation.id, kind: operation.kind, customerName: operation.customerName });
      continue;
    }

    const isTransient = result.code === 'INTERNAL'
      || result.code === 'REQUEST_IN_PROGRESS'
      || result.code === 'VOICE_PROVIDER_UNAVAILABLE'
      || result.code === 'RATE_LIMITED';
    const state = isTransient && operation.attempts < MAX_RETRYABLE_ATTEMPTS
      ? SyncState.PENDING
      : result.code === 'CONFLICT' || result.code === 'NOT_FOUND' || result.code === 'VERSION_MISMATCH'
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

  const remaining = await store.listOperations(ownerUserId);
  const next = remaining
    .filter((operation) => operation.state === SyncState.PENDING)
    .map((operation) => operation.nextAttemptAt);
  return {
    syncedCount,
    syncedOperations,
    nextAttemptAt: next.length ? Math.min(...next) : null,
  };
}

type SendResult =
  | { ok: true; kind: 'customer'; customer: MerchantCustomer }
  | { ok: true; kind: 'entry'; entryId: string }
  | { ok: false; code: string; message: string };

async function send(
  operation: OfflineOperation,
  store: Pick<OfflineSqliteStore, 'saveDraftEntryId'>,
  token: string | null = currentToken(),
): Promise<SendResult> {
  const api: typeof rawApi = (path, init = {}) => rawApi(path, { ...init, token });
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

  let draftEntryId = operation.draftEntryId;
  if (!draftEntryId) {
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
    draftEntryId = draft.data.id;
    await store.saveDraftEntryId(operation.id, operation.ownerUserId, draftEntryId);
  }
  const confirmed = await api(`/v1/ledger/entries/${draftEntryId}/confirm`, { method: 'POST' });
  if (!confirmed.ok) {
    const transient = confirmed.error.code === 'INTERNAL'
      || confirmed.error.code === 'REQUEST_IN_PROGRESS'
      || confirmed.error.code === 'RATE_LIMITED';
    if (!transient) {
      const discarded = await api(`/v1/ledger/entries/${draftEntryId}/discard`, { method: 'POST' });
      if (discarded.ok) {
        return {
          ok: false,
          code: 'DRAFT_DISCARDED',
          message: `${confirmed.error.message} The pending server draft was discarded; enter a new transaction after correcting the issue.`,
        };
      }
      return { ok: false, code: discarded.error.code, message: discarded.error.message };
    }
    return { ok: false, code: confirmed.error.code, message: confirmed.error.message };
  }
  return { ok: true, kind: 'entry', entryId: draftEntryId };
}
