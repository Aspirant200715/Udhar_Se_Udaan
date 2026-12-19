import { describe, expect, it, vi } from 'vitest';
import { LedgerEntryType, SyncState } from '@udaan/shared';
import { retryDelayMs, syncPendingOperations } from './queue';
import type { OfflineOperation } from './types';

vi.mock('./sqlite-store', () => ({ offlineSqliteStore: {} }));
vi.mock('../api/client', () => ({ api: vi.fn(), currentToken: () => 'session-token' }));

const pendingOperation = (): OfflineOperation => ({
  id: 'operation-a',
  ownerUserId: 'merchant-a',
  kind: 'UDHAAR',
  merchantCustomerId: 'customer-a',
  customerName: 'Sunita',
  payload: { type: LedgerEntryType.UDHAAR, amountPaise: 5000, source: 'MANUAL' },
  clientTxnId: 'same-transaction-id',
  idempotencyKey: 'same-transaction-id',
  createdAt: 1,
  attempts: 0,
  nextAttemptAt: 0,
  state: SyncState.PENDING,
  errorCode: null,
  errorMessage: null,
  serverEntryId: null,
  draftEntryId: null,
});

function fakeStore(initial = pendingOperation()) {
  let operations = [initial];
  const failed: Array<{ state: string; attempts: number; nextAttemptAt: number }> = [];
  return {
    failed,
    remaining: () => operations,
    store: {
      listOperations: async () => operations,
      getLocalCustomer: async () => null,
      beginAttempt: async (id: string) => {
        operations = operations.map((operation) => operation.id === id
          ? { ...operation, attempts: operation.attempts + 1 }
          : operation);
      },
      failOperation: async (operation: OfflineOperation, state: string, attempts: number, nextAttemptAt: number) => {
        failed.push({ state, attempts, nextAttemptAt });
        operations = operations.map((item) => item.id === operation.id
          ? { ...item, state: state as OfflineOperation['state'], attempts, nextAttemptAt }
          : item);
      },
      resolveLocalCustomer: async () => undefined,
      saveServerEntryId: async () => undefined,
      saveDraftEntryId: async () => undefined,
      completeOperation: async (operation: OfflineOperation) => {
        operations = operations.filter((item) => item.id !== operation.id);
      },
    },
  };
}

describe('offline sync queue', () => {
  it('uses capped exponential backoff with lower/upper jitter bounds', () => {
    expect(retryDelayMs(1, () => 0)).toBe(500);
    expect(retryDelayMs(1, () => 1)).toBe(1000);
    expect(retryDelayMs(20, () => 1)).toBe(60000);
  });

  it('keeps a transient failure pending and retries using the original transaction key', async () => {
    const fake = fakeStore();
    const keys: string[] = [];
    const result = await syncPendingOperations('merchant-a', 10_000, {
      store: fake.store,
      random: () => 0,
      send: async (operation) => {
        keys.push(operation.clientTxnId);
        return { ok: false, code: 'INTERNAL', message: 'offline' };
      },
    });

    expect(keys).toEqual(['same-transaction-id']);
    expect(fake.failed).toEqual([{ state: SyncState.PENDING, attempts: 1, nextAttemptAt: 10_500 }]);
    expect(result.nextAttemptAt).toBe(10_500);
    await syncPendingOperations('merchant-a', 10_500, {
      store: fake.store,
      send: async (operation) => {
        keys.push(operation.clientTxnId);
        return { ok: true, kind: 'entry', entryId: 'entry-a' };
      },
    });
    expect(keys).toEqual(['same-transaction-id', 'same-transaction-id']);
    expect(fake.remaining()).toEqual([]);
  });

  it('retains server validation rejection as FAILED instead of dropping it', async () => {
    const fake = fakeStore();
    await syncPendingOperations('merchant-a', 10_000, {
      store: fake.store,
      send: async () => ({ ok: false, code: 'VALIDATION', message: 'invalid amount' }),
    });
    expect(fake.failed).toEqual([{ state: SyncState.FAILED, attempts: 1, nextAttemptAt: 0 }]);
  });

  it('sends a new-customer operation instead of waiting for its own server ID', async () => {
    const customerOp: OfflineOperation = {
      ...pendingOperation(), id: 'local-1', kind: 'CUSTOMER', merchantCustomerId: undefined, localCustomerId: 'local-1',
      customerName: 'Meena akka', payload: { phone: '+919876500011', name: 'Meena Kumari', displayName: 'Meena akka' } as never,
    };
    const fake = fakeStore(customerOp);
    fake.store.getLocalCustomer = async () => ({ localId: 'local-1', serverId: null, state: SyncState.PENDING } as never);
    const send = vi.fn().mockResolvedValue({ ok: true, kind: 'customer', customer: { id: 'server-1' } });
    const result = await syncPendingOperations('merchant-a', 10, { store: fake.store, send });
    expect(send).toHaveBeenCalledOnce();
    expect(result.syncedCount).toBe(1);
  });
});
