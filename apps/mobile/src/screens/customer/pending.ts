import * as SecureStore from 'expo-secure-store';
import type { ApiResponse } from '@udaan/shared';
import { submitWithRetry, type SubmitOutcome } from './submit';

// A payment or repayment whose outcome isn't known yet. It is saved, with its fixed payload and
// request IDs, before the first send, so leaving the screen, restarting the app or signing out can
// never turn it into a second transaction: it can only be resent exactly as it was.
export type PendingWrite =
  | { kind: 'PAY'; ownerUserId: string; qr: string; shopName: string; amountPaise: number; idempotencyKey: string; clientTxnId: string; createdAt: string }
  | { kind: 'REPAY'; ownerUserId: string; amountPaise: number; idempotencyKey: string; clientTxnId: string; createdAt: string };

export type KeyValueStorage = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

const secureStorage: KeyValueStorage = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) => SecureStore.setItemAsync(key, value),
  remove: (key) => SecureStore.deleteItemAsync(key),
};

const keyFor = (ownerUserId: string) => `udaan.pending.${ownerUserId}`;

export function pendingStore(storage: KeyValueStorage = secureStorage) {
  return {
    async load(ownerUserId: string): Promise<PendingWrite | null> {
      const raw = await storage.get(keyFor(ownerUserId)).catch(() => null);
      if (!raw) return null;
      try {
        const pending = JSON.parse(raw) as PendingWrite;
        return pending.ownerUserId === ownerUserId ? pending : null;
      } catch {
        return null;
      }
    },
    save: (pending: PendingWrite) => storage.set(keyFor(pending.ownerUserId), JSON.stringify(pending)),
    /** Clears only the write it was given, so a stale screen can't drop a newer one. */
    async clear(pending: PendingWrite) {
      const current = await this.load(pending.ownerUserId);
      if (current?.clientTxnId === pending.clientTxnId) await storage.remove(keyFor(pending.ownerUserId));
    },
  };
}

/**
 * Sends a saved write (again) with its original IDs. A definite answer (success or a business
 * rejection) clears it; an uncertain one keeps it for the next "check".
 */
export async function settlePending<T>(
  store: ReturnType<typeof pendingStore>,
  pending: PendingWrite,
  send: (p: PendingWrite) => Promise<ApiResponse<T>>,
  opts: Parameters<typeof submitWithRetry>[1] = {},
): Promise<SubmitOutcome<T>> {
  const outcome = await submitWithRetry(() => send(pending), opts);
  if (outcome.kind !== 'uncertain') await store.clear(pending);
  return outcome;
}
