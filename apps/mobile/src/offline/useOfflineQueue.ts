import { useCallback, useEffect, useRef, useState } from 'react';
import * as Network from 'expo-network';
import { offlineSqliteStore } from './sqlite-store';
import { syncPendingOperations } from './queue';
import type { LocalCustomer, OfflineOperation } from './types';
import { useI18n } from '../i18n';

export function useOfflineQueue(
  ownerUserId: string,
  afterSync: (operations: SyncSummaryOperation[]) => Promise<void>,
) {
  const { t } = useI18n();
  const [networkConnected, setNetworkConnected] = useState<boolean | null>(null);
  const [localCustomers, setLocalCustomers] = useState<LocalCustomer[]>([]);
  const [offlineOperations, setOfflineOperations] = useState<OfflineOperation[]>([]);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const queueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueRunning = useRef(false);
  const rerunRequested = useRef(false);
  const syncQueueRef = useRef<(() => Promise<void>) | null>(null);

  const refreshOfflineState = useCallback(async () => {
    if (!ownerUserId) return;
    const [local, operations] = await Promise.all([
      offlineSqliteStore.listLocalCustomers(ownerUserId),
      offlineSqliteStore.listOperations(ownerUserId),
    ]);
    setLocalCustomers(local);
    setOfflineOperations(operations);
  }, [ownerUserId]);

  const syncQueue = useCallback(async () => {
    if (!ownerUserId || networkConnected === false) return;
    // A sync already running may have listed the queue before this new entry: run once more after it.
    if (queueRunning.current) { rerunRequested.current = true; return; }
    queueRunning.current = true;
    rerunRequested.current = false;
    setQueueBusy(true);
    setQueueError(null);
    try {
      const result = await syncPendingOperations(ownerUserId);
      await refreshOfflineState();
      if (result.syncedOperations.length) await afterSync(result.syncedOperations);
      if (result.nextAttemptAt !== null) {
        if (queueTimer.current) clearTimeout(queueTimer.current);
        queueTimer.current = setTimeout(() => { void syncQueue(); }, Math.max(0, result.nextAttemptAt - Date.now()));
      }
    } catch {
      setQueueError(t('Could not load or sync saved entries. They remain on this device; try again.'));
    } finally {
      queueRunning.current = false;
      setQueueBusy(false);
      if (rerunRequested.current) void syncQueueRef.current?.();
    }
  }, [afterSync, networkConnected, ownerUserId, refreshOfflineState]);
  syncQueueRef.current = syncQueue;

  useEffect(() => {
    void refreshOfflineState().then(() => { void syncQueue(); }).catch(() => {
      setQueueError(t('Could not open saved entries on this device.'));
    });
    void Network.getNetworkStateAsync().then((state) => {
      setNetworkConnected(state.isConnected === true && state.isInternetReachable !== false);
    }).catch(() => setNetworkConnected(null));
    const subscription = Network.addNetworkStateListener((state) => {
      const connected = state.isConnected === true && state.isInternetReachable !== false;
      setNetworkConnected(connected);
      if (connected) void syncQueue();
    });
    return () => {
      if (queueTimer.current) clearTimeout(queueTimer.current);
      subscription.remove();
    };
  }, [refreshOfflineState, syncQueue]);

  const retryQueued = useCallback(async (operation: OfflineOperation) => {
    await offlineSqliteStore.retry(operation.id, ownerUserId);
    await refreshOfflineState();
    void syncQueue();
  }, [ownerUserId, refreshOfflineState, syncQueue]);

  return {
    networkConnected,
    localCustomers,
    offlineOperations,
    queueBusy,
    queueError,
    refreshOfflineState,
    syncQueue,
    retryQueued,
  };
}

type SyncSummaryOperation = { id: string; kind: OfflineOperation['kind']; customerName: string };
