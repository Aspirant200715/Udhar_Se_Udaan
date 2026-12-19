import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { audit } from '../lib/audit';
import { prisma } from '../lib/db';
import { withTxRetry } from '../lib/tx';
import { hasDatabase } from './test-db';

describe.skipIf(!hasDatabase)('transaction retries on Postgres', () => {
  it('enforces the bounded transaction timeout', async () => {
    const started = Date.now();
    await expect(withTxRetry(async (tx) => {
      await tx.$executeRaw`SELECT pg_sleep(10.5)`;
    })).rejects.toMatchObject({ code: 'P2028' });
    expect(Date.now() - started).toBeLessThan(12_000);
  }, 15_000);

  it('retries an actual deadlock using a new transaction', async () => {
    const type = randomUUID();
    const [a, b] = await Promise.all([
      prisma.auditLog.create({ data: { action: 'LOCK_TARGET', entityType: type, entityId: 'first' } }),
      prisma.auditLog.create({ data: { action: 'LOCK_TARGET', entityType: type, entityId: 'second' } }),
    ]);
    let locked = 0;
    let ready!: () => void;
    const bothLocked = new Promise<void>((resolve) => { ready = resolve; });
    const attempts: [{ count: number }, { count: number }] = [{ count: 0 }, { count: 0 }];

    try {
      const lockOrders = [[a, b, attempts[0]], [b, a, attempts[1]]] as const;
      const results = await Promise.allSettled(lockOrders.map(([first, second, attempt]) =>
        withTxRetry(async (tx) => {
          attempt.count++;
          await tx.$queryRaw`SELECT id FROM "AuditLog" WHERE id = ${first.id} FOR UPDATE`;
          if (attempt.count === 1) {
            if (++locked === 2) ready();
            await bothLocked;
          }
          await tx.$queryRaw`SELECT id FROM "AuditLog" WHERE id = ${second.id} FOR UPDATE`;
          await audit(tx, 'COMMITTED', { type, id: first.id });
          return first.id;
        }),
      ));
      expect(results).toEqual([{ status: 'fulfilled', value: a.id }, { status: 'fulfilled', value: b.id }]);
      expect(attempts.map(({ count }) => count).sort()).toEqual([1, 2]);
      expect(await prisma.auditLog.count({ where: { entityType: type, action: 'COMMITTED' } })).toBe(2);
    } finally {
      await prisma.auditLog.deleteMany({ where: { entityType: type } });
    }
  }, 15_000);

  it('retries 40001 at most three times and rolls back every failed attempt', async () => {
    const type = randomUUID();
    let attempts = 0;
    await expect(withTxRetry(async (tx) => {
      attempts++;
      await audit(tx, 'BEFORE_CONFLICT', { type, id: 'test' });
      await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION 'test serialization failure' USING ERRCODE = '40001'; END $$`;
    })).rejects.toMatchObject({ code: 'P2010', meta: { code: '40001' } });
    expect(attempts).toBe(4);
    expect(await prisma.auditLog.count({ where: { entityType: type } })).toBe(0);
  });

  it('does not retry unrelated errors', async () => {
    const error = new Error('test failure');
    let attempts = 0;
    await expect(withTxRetry(async () => {
      attempts++;
      throw error;
    })).rejects.toBe(error);
    expect(attempts).toBe(1);
  });
});
