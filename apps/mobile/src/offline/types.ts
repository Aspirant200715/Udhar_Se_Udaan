import { LedgerEntryType, type CreateCustomerBody, type EntrySource, type SyncState } from '@udaan/shared';

export type OfflineOperationKind = 'CUSTOMER' | 'UDHAAR' | 'REPAYMENT';

export type OfflineLedgerPayload = {
  type: typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT;
  amountPaise: number;
  source: EntrySource;
  transcript?: string;
};

export type OfflineOperation = {
  id: string;
  ownerUserId: string;
  kind: OfflineOperationKind;
  localCustomerId?: string;
  merchantCustomerId?: string;
  customerName: string;
  payload: CreateCustomerBody | OfflineLedgerPayload;
  clientTxnId: string;
  idempotencyKey: string;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  state: SyncState;
  errorCode: string | null;
  errorMessage: string | null;
  serverEntryId: string | null;
  draftEntryId: string | null;
};

export type LocalCustomer = {
  localId: string;
  ownerUserId: string;
  serverId: string | null;
  clientTxnId: string;
  payload: CreateCustomerBody;
  createdAt: number;
  state: SyncState;
  errorCode: string | null;
  errorMessage: string | null;
};

export type OfflineCustomerView = {
  id: string;
  merchantId: string;
  customerId: string;
  displayName: string;
  customerName: string;
  customerPhone: string;
  outstandingPaise: 0;
  lastEntryAt: null;
  offlineLocalId: string;
  syncState: SyncState;
  syncError: string | null;
};

export type SyncSummary = {
  syncedCount: number;
  syncedOperations: Array<{ id: string; kind: OfflineOperationKind; customerName: string }>;
  nextAttemptAt: number | null;
};
