import { describe, expect, it, vi } from 'vitest';
import type { ApiResponse } from '@udaan/shared';
import { pendingStore, settlePending, type KeyValueStorage, type PendingWrite } from './pending';

vi.mock('expo-secure-store', () => ({}));

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => { data.set(k, v); },
    remove: async (k) => { data.delete(k); },
  };
}

/** A server that commits by idempotency key and can lose its response once. */
function fakeServer() {
  const committed = new Map<string, { id: string; clientTxnId: string }>();
  let loseNext = false;
  return {
    committed,
    loseNextResponse: () => { loseNext = true; },
    send: async (p: PendingWrite): Promise<ApiResponse<{ id: string }>> => {
      const existing = committed.get(p.idempotencyKey);
      const row = existing ?? { id: `pay-${committed.size + 1}`, clientTxnId: p.clientTxnId };
      committed.set(p.idempotencyKey, row);
      if (loseNext) {
        loseNext = false;
        return { ok: false, error: { code: 'INTERNAL', message: 'Network error, will retry' }, requestId: 'r' };
      }
      return { ok: true, data: { id: row.id }, requestId: 'r' };
    },
  };
}

const pay = (ownerUserId = 'user-a'): PendingWrite => ({
  kind: 'PAY', ownerUserId, qr: 'upi://pay?pa=shop@demo', shopName: 'Shop', amountPaise: 12_000,
  idempotencyKey: 'key-1', clientTxnId: 'cust-txn-1', createdAt: '2026-12-19T10:00:00.000Z',
});

describe('pending payments', () => {
  it('recovers a committed payment whose response was lost, across an app restart, without a second charge', async () => {
    const storage = memoryStorage();
    const server = fakeServer();
    const pending = pay();
    await pendingStore(storage).save(pending); // saved before the first send

    server.loseNextResponse();
    const first = await settlePending(pendingStore(storage), pending, server.send, { attempts: 1, wait: async () => undefined });
    expect(first.kind).toBe('uncertain');
    expect(server.committed.size).toBe(1);

    // App restarts: a new store instance finds the same write with the same IDs.
    const restored = await pendingStore(storage).load('user-a');
    expect(restored).toEqual(pending);
    const second = await settlePending(pendingStore(storage), restored!, server.send, { wait: async () => undefined });
    expect(second).toEqual({ kind: 'ok', data: { id: 'pay-1' } });
    expect(server.committed.size).toBe(1);
    expect(await pendingStore(storage).load('user-a')).toBeNull();
  });

  it('keeps each customer\'s pending write to themselves', async () => {
    const storage = memoryStorage();
    await pendingStore(storage).save(pay('user-a'));
    expect(await pendingStore(storage).load('user-b')).toBeNull();
    expect(await pendingStore(storage).load('user-a')).not.toBeNull();
  });

  it('does not clear a newer pending write when an older one settles', async () => {
    const storage = memoryStorage();
    const store = pendingStore(storage);
    const older = pay();
    const newer = { ...pay(), idempotencyKey: 'key-2', clientTxnId: 'cust-txn-2' };
    await store.save(newer);
    await store.clear(older);
    expect(await store.load('user-a')).toEqual(newer);
  });

  it('stops resending once the session that started it has ended', async () => {
    const storage = memoryStorage();
    const send = vi.fn();
    const outcome = await settlePending(pendingStore(storage), pay(), send, { isCurrent: () => false });
    expect(outcome.kind).toBe('uncertain');
    expect(send).not.toHaveBeenCalled();
  });
});
