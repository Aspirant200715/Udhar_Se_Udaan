import * as SQLite from 'expo-sqlite';
import { SyncState, type CreateCustomerBody, type MerchantCustomer } from '@udaan/shared';
import type { LocalCustomer, OfflineLedgerPayload, OfflineOperation, OfflineOperationKind } from './types';

type OperationRow = {
  id: string;
  merchant_id: string;
  kind: OfflineOperationKind;
  local_customer_id: string | null;
  merchant_customer_id: string | null;
  customer_name: string;
  payload_json: string;
  client_txn_id: string;
  idempotency_key: string;
  created_at: number;
  attempts: number;
  next_attempt_at: number;
  sync_state: string;
  error_code: string | null;
  error_message: string | null;
  server_entry_id: string | null;
};

type CustomerRow = {
  local_id: string;
  merchant_id: string;
  server_id: string | null;
  client_txn_id: string;
  payload_json: string;
  created_at: number;
  sync_state: string;
  error_code: string | null;
  error_message: string | null;
};

export class OfflineSqliteStore {
  private databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

  async enqueueCustomer(
    merchantId: string,
    localId: string,
    clientTxnId: string,
    payload: CreateCustomerBody,
    createdAt: number,
  ): Promise<LocalCustomer> {
    const db = await this.database();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO offline_customers
          (local_id, merchant_id, server_id, client_txn_id, payload_json, created_at, sync_state)
         VALUES (?, ?, NULL, ?, ?, ?, ?)`,
        localId, merchantId, clientTxnId, JSON.stringify(payload), createdAt, SyncState.PENDING,
      );
      await db.runAsync(
        `INSERT INTO offline_operations
          (id, merchant_id, kind, local_customer_id, customer_name, payload_json, client_txn_id,
           idempotency_key, created_at, attempts, next_attempt_at, sync_state)
         VALUES (?, ?, 'CUSTOMER', ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        localId, merchantId, localId, payload.displayName, JSON.stringify(payload), clientTxnId,
        clientTxnId, createdAt, SyncState.PENDING,
      );
    });
    return {
      localId, merchantId, serverId: null, clientTxnId, payload, createdAt,
      state: SyncState.PENDING, errorCode: null, errorMessage: null,
    };
  }

  async enqueueLedger(input: {
    merchantId: string;
    operationId: string;
    kind: 'UDHAAR' | 'REPAYMENT';
    localCustomerId?: string;
    merchantCustomerId?: string;
    customerName: string;
    clientTxnId: string;
    payload: OfflineLedgerPayload;
    createdAt: number;
  }): Promise<OfflineOperation> {
    const db = await this.database();
    await db.runAsync(
      `INSERT INTO offline_operations
        (id, merchant_id, kind, local_customer_id, merchant_customer_id, customer_name,
         payload_json, client_txn_id, idempotency_key, created_at, attempts, next_attempt_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
      input.operationId,
      input.merchantId,
      input.kind,
      input.localCustomerId ?? null,
      input.merchantCustomerId ?? null,
      input.customerName,
      JSON.stringify(input.payload),
      input.clientTxnId,
      input.clientTxnId,
      input.createdAt,
      SyncState.PENDING,
    );
    return {
      id: input.operationId,
      merchantId: input.merchantId,
      kind: input.kind,
      localCustomerId: input.localCustomerId,
      merchantCustomerId: input.merchantCustomerId,
      customerName: input.customerName,
      payload: input.payload,
      clientTxnId: input.clientTxnId,
      idempotencyKey: input.clientTxnId,
      createdAt: input.createdAt,
      attempts: 0,
      nextAttemptAt: 0,
      state: SyncState.PENDING,
      errorCode: null,
      errorMessage: null,
      serverEntryId: null,
    };
  }

  async listOperations(merchantId: string): Promise<OfflineOperation[]> {
    const db = await this.database();
    const rows = await db.getAllAsync<OperationRow>(
      `SELECT * FROM offline_operations WHERE merchant_id = ? ORDER BY sequence_id ASC`,
      merchantId,
    );
    return rows.map(mapOperation);
  }

  async listLocalCustomers(merchantId: string): Promise<LocalCustomer[]> {
    const db = await this.database();
    const rows = await db.getAllAsync<CustomerRow>(
      `SELECT * FROM offline_customers WHERE merchant_id = ? ORDER BY created_at ASC, local_id ASC`,
      merchantId,
    );
    return rows.map(mapCustomer);
  }

  async getLocalCustomer(localId: string, merchantId: string): Promise<LocalCustomer | null> {
    const db = await this.database();
    const row = await db.getFirstAsync<CustomerRow>(
      `SELECT * FROM offline_customers WHERE local_id = ? AND merchant_id = ?`,
      localId, merchantId,
    );
    return row ? mapCustomer(row) : null;
  }

  async beginAttempt(operationId: string): Promise<void> {
    const db = await this.database();
    await db.runAsync(
      `UPDATE offline_operations SET attempts = attempts + 1
       WHERE id = ? AND sync_state = ?`,
      operationId, SyncState.PENDING,
    );
  }

  async getOperation(operationId: string, merchantId: string): Promise<OfflineOperation | null> {
    const db = await this.database();
    const row = await db.getFirstAsync<OperationRow>(
      `SELECT * FROM offline_operations WHERE id = ? AND merchant_id = ?`,
      operationId, merchantId,
    );
    return row ? mapOperation(row) : null;
  }

  async saveServerEntryId(operationId: string, serverEntryId: string): Promise<void> {
    const db = await this.database();
    await db.runAsync(
      `UPDATE offline_operations SET server_entry_id = ? WHERE id = ?`,
      serverEntryId, operationId,
    );
  }

  async resolveLocalCustomer(localId: string, merchantId: string, customer: MerchantCustomer): Promise<void> {
    const db = await this.database();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE offline_customers SET server_id = ?, sync_state = ?, error_code = NULL, error_message = NULL
         WHERE local_id = ? AND merchant_id = ?`,
        customer.id, SyncState.SYNCED, localId, merchantId,
      );
      await db.runAsync(`DELETE FROM offline_operations WHERE id = ? AND merchant_id = ?`, localId, merchantId);
      await db.runAsync(
        `UPDATE offline_operations SET sync_state = ?, error_code = NULL, error_message = NULL,
         next_attempt_at = 0 WHERE local_customer_id = ? AND merchant_id = ? AND sync_state = ?`,
        SyncState.PENDING, localId, merchantId, SyncState.CONFLICTED,
      );
    });
  }

  async failOperation(
    operation: OfflineOperation,
    state: typeof SyncState.FAILED | typeof SyncState.CONFLICTED | typeof SyncState.PENDING,
    attempts: number,
    nextAttemptAt: number,
    errorCode: string,
    errorMessage: string,
  ): Promise<void> {
    const db = await this.database();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE offline_operations
         SET attempts = ?, next_attempt_at = ?, sync_state = ?, error_code = ?, error_message = ?
         WHERE id = ? AND merchant_id = ?`,
        attempts, nextAttemptAt, state, errorCode, errorMessage, operation.id, operation.merchantId,
      );
      if (operation.kind === 'CUSTOMER' && operation.localCustomerId) {
        await db.runAsync(
          `UPDATE offline_customers SET sync_state = ?, error_code = ?, error_message = ?
           WHERE local_id = ? AND merchant_id = ?`,
          state, errorCode, errorMessage, operation.localCustomerId, operation.merchantId,
        );
      }
    });
  }

  async completeOperation(operation: OfflineOperation): Promise<void> {
    const db = await this.database();
    await db.runAsync(`DELETE FROM offline_operations WHERE id = ? AND merchant_id = ?`, operation.id, operation.merchantId);
  }

  async retry(operationId: string, merchantId: string): Promise<void> {
    const db = await this.database();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE offline_operations
         SET sync_state = ?, attempts = 0, next_attempt_at = 0, error_code = NULL, error_message = NULL
         WHERE id = ? AND merchant_id = ?`,
        SyncState.PENDING, operationId, merchantId,
      );
      await db.runAsync(
        `UPDATE offline_customers SET sync_state = ?, error_code = NULL, error_message = NULL
         WHERE local_id = ? AND merchant_id = ? AND server_id IS NULL`,
        SyncState.PENDING, operationId, merchantId,
      );
    });
  }

  async updateOperationState(
    operationId: string,
    merchantId: string,
    state: typeof SyncState.PENDING | typeof SyncState.FAILED | typeof SyncState.CONFLICTED,
  ): Promise<void> {
    const db = await this.database();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE offline_operations SET sync_state = ?, error_code = NULL, error_message = NULL,
         next_attempt_at = 0 WHERE id = ? AND merchant_id = ?`,
        state, operationId, merchantId,
      );
      await db.runAsync(
        `UPDATE offline_customers SET sync_state = ?, error_code = NULL, error_message = NULL
         WHERE local_id = ? AND merchant_id = ? AND server_id IS NULL`,
        state, operationId, merchantId,
      );
    });
  }

  private database(): Promise<SQLite.SQLiteDatabase> {
    if (!this.databasePromise) {
      this.databasePromise = SQLite.openDatabaseAsync('udaan-offline.db').then(async (db) => {
        await db.execAsync(`
          PRAGMA journal_mode = WAL;
          CREATE TABLE IF NOT EXISTS offline_customers (
            local_id TEXT PRIMARY KEY NOT NULL,
            merchant_id TEXT NOT NULL,
            server_id TEXT,
            client_txn_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            sync_state TEXT NOT NULL,
            error_code TEXT,
            error_message TEXT
          );
          CREATE INDEX IF NOT EXISTS offline_customers_by_merchant
            ON offline_customers (merchant_id, created_at);
          CREATE TABLE IF NOT EXISTS offline_operations (
            sequence_id INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT NOT NULL UNIQUE,
            merchant_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            local_customer_id TEXT,
            merchant_customer_id TEXT,
            customer_name TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            client_txn_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            next_attempt_at INTEGER NOT NULL DEFAULT 0,
            sync_state TEXT NOT NULL,
            error_code TEXT,
            error_message TEXT,
            server_entry_id TEXT
          );
          CREATE INDEX IF NOT EXISTS offline_operations_queue
            ON offline_operations (merchant_id, sync_state, sequence_id);
          CREATE UNIQUE INDEX IF NOT EXISTS offline_operations_transaction
            ON offline_operations (merchant_id, client_txn_id);
        `);
        return db;
      }).catch((error: unknown) => {
        this.databasePromise = null;
        throw error;
      });
    }
    return this.databasePromise;
  }
}

export const offlineSqliteStore = new OfflineSqliteStore();

function mapOperation(row: OperationRow): OfflineOperation {
  return {
    id: row.id,
    merchantId: row.merchant_id,
    kind: row.kind,
    ...(row.local_customer_id ? { localCustomerId: row.local_customer_id } : {}),
    ...(row.merchant_customer_id ? { merchantCustomerId: row.merchant_customer_id } : {}),
    customerName: row.customer_name,
    payload: JSON.parse(row.payload_json) as CreateCustomerBody | OfflineLedgerPayload,
    clientTxnId: row.client_txn_id,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    state: row.sync_state as OfflineOperation['state'],
    errorCode: row.error_code,
    errorMessage: row.error_message,
    serverEntryId: row.server_entry_id,
  };
}

function mapCustomer(row: CustomerRow): LocalCustomer {
  return {
    localId: row.local_id,
    merchantId: row.merchant_id,
    serverId: row.server_id,
    clientTxnId: row.client_txn_id,
    payload: JSON.parse(row.payload_json) as CreateCustomerBody,
    createdAt: row.created_at,
    state: row.sync_state as LocalCustomer['state'],
    errorCode: row.error_code,
    errorMessage: row.error_message,
  };
}
