import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { RouteDef } from '@udaan/shared';
import { buildApp } from '../app';
import { audit } from '../lib/audit';
import { getConfig } from '../lib/config';
import { prisma } from '../lib/db';
import { AppError } from '../lib/errors';
import { withIdempotency } from '../lib/idempotency';
import { signToken } from '../lib/jwt';
import { route } from '../lib/route';
import { hasDatabase } from './test-db';

describe.skipIf(!hasDatabase)('idempotent routes on Postgres', () => {
  const run = randomUUID();
  const user = `${run}:user`;
  const base = `/test/${run}`;
  const scope = `${user}:POST ${base}/:id`;
  const handlerCalls: string[] = [];
  const failNext = new Set<string>();
  const forbidden = new Set<string>();
  let pause: { id: string; entered: () => void; resume: Promise<void> } | undefined;
  let app: FastifyInstance;
  const bearer = (userId: string) => `Bearer ${signToken({
    userId, role: 'MERCHANT', merchantId: null, customerId: null,
  }, getConfig().JWT_SECRET, 60).token}`;

  beforeAll(async () => {
    app = buildApp();
    const def = {
      method: 'POST', path: `${base}/:id`, summary: 'Test mutation', owner: 'Karthikeya63056',
      issue: 4, caller: 'merchant', idempotent: true,
      params: z.object({ id: z.string() }),
      body: z.object({ amounts: z.record(z.number()) }),
      response: z.object({ id: z.string() }),
    } satisfies RouteDef;

    for (const path of [def.path, `${base}/other/:id`]) {
      route(app, { ...def, path }, async ({ params, body, req, reply }, tx) => {
        handlerCalls.push(params.id);
        const notification = await tx.notification.create({
          data: { phone: 'test', channel: 'TEST', template: run, payload: body },
        });
        await audit(tx, params.id, { type: run, id: notification.id }, { channel: 'TEST' }, req);
        if (params.id === pause?.id) {
          const held = pause;
          pause = undefined;
          held.entered();
          await held.resume;
        }
        if (failNext.delete(params.id)) throw new AppError('CONFLICT', 'Retry this test mutation');
        reply.code(201);
        return { id: notification.id };
      }, {
        authorize: async ({ params }) => {
          if (forbidden.has(params.id)) throw new AppError('FORBIDDEN', 'Access denied');
        },
      });
    }
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await prisma.auditLog.deleteMany({ where: { entityType: run } });
    await prisma.notification.deleteMany({ where: { template: run } });
    await prisma.idempotencyRecord.deleteMany({ where: { scope: { startsWith: run } } });
  });

  function post(id: string, options: {
    key?: string | string[] | null;
    amounts?: Record<string, number>;
    userId?: string | null;
    requestId?: string;
    otherRoute?: boolean;
  } = {}) {
    const { key = `key-${id}`, amounts = { a: 1, b: 2 }, userId = user, requestId, otherRoute } = options;
    return app.inject({
      method: 'POST',
      url: `${base}${otherRoute ? '/other' : ''}/${id}`,
      headers: {
        ...(key === null ? {} : { 'Idempotency-Key': key }),
        ...(userId === null ? {} : { authorization: bearer(userId) }),
        ...(requestId ? { 'x-request-id': requestId } : {}),
      },
      payload: { amounts },
    });
  }

  function holdHandler(id: string) {
    let entered!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const resume = new Promise<void>((resolve) => { release = resolve; });
    pause = { id, entered, resume };
    return { ready, release };
  }

  it('runs one parallel handler and replays its committed status and data with a fresh request ID', async () => {
    const held = holdHandler('parallel');
    const original = post('parallel', { requestId: 'original-request' });
    const [first, parallel] = await Promise.all([
      original,
      Promise.race([held.ready, original.then((res) => { throw new Error(`Original request completed early: ${res.statusCode}`); })])
        .then(() => post('parallel')).finally(held.release),
    ]);
    expect(first.statusCode, first.body).toBe(201);
    expect(parallel.statusCode, parallel.body).toBe(409);
    expect(parallel.json().error.code).toBe('REQUEST_IN_PROGRESS');

    const replay = await post('parallel', { requestId: 'replay-request', amounts: { b: 2, a: 1 } });
    expect(replay.statusCode, replay.body).toBe(201);
    expect(replay.json()).toMatchObject({ data: first.json().data, requestId: 'replay-request' });
    expect(replay.headers['x-request-id']).toBe('replay-request');
    expect(handlerCalls.filter((id) => id === 'parallel')).toHaveLength(1);
    expect(await prisma.auditLog.findMany({ where: { entityType: run, action: 'parallel' } })).toEqual([
      expect.objectContaining({
        entityId: first.json().data.id, requestId: 'original-request', actorUserId: user, metadata: { channel: 'TEST' },
      }),
    ]);
  });

  it('rejects changed body or target; scopes keys independently by user and route', async () => {
    const key = 'shared-test-key';
    expect((await post('scope', { key })).statusCode).toBe(201);
    for (const response of [
      await post('scope', { key, amounts: { a: 3 } }),
      await post('different-target', { key }),
    ]) {
      expect(response.statusCode).toBe(422);
      expect(response.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    }
    expect((await post('scope', { key, userId: `${run}:other-user` })).statusCode).toBe(201);
    expect((await post('scope', { key, otherRoute: true })).statusCode).toBe(201);
    expect(handlerCalls.filter((id) => id === 'scope')).toHaveLength(3);
  });

  it('requires authentication and one valid key before running the handler', async () => {
    expect((await post('invalid', { userId: null })).statusCode).toBe(401);
    for (const key of [null, 'short', 'x'.repeat(129), ['first-key', 'second-key']]) {
      expect((await post('invalid', { key })).statusCode).toBe(400);
    }
    expect(handlerCalls).not.toContain('invalid');
  });

  it('runs resource authorization again before serving a replay', async () => {
    expect((await post('access')).statusCode).toBe(201);
    forbidden.add('access');
    expect((await post('access')).statusCode).toBe(403);
    expect(handlerCalls.filter((id) => id === 'access')).toHaveLength(1);
  });

  it('rolls back the business write and audit row on failure, then releases the key for retry', async () => {
    failNext.add('rollback');
    const countBefore = await prisma.notification.count({ where: { template: run } });

    expect((await post('rollback')).statusCode).toBe(409);
    expect(await prisma.notification.count({ where: { template: run } })).toBe(countBefore);
    expect(await prisma.auditLog.count({ where: { entityType: run, action: 'rollback' } })).toBe(0);
    expect(await prisma.idempotencyRecord.findUnique({ where: { scope_key: { scope, key: 'key-rollback' } } })).toBeNull();

    expect((await post('rollback')).statusCode).toBe(201);
    expect(await prisma.notification.count({ where: { template: run } })).toBe(countBefore + 1);
    expect(await prisma.auditLog.count({ where: { entityType: run, action: 'rollback' } })).toBe(1);
  });

  it('reclaims an abandoned claim only for the original payload and only once', async () => {
    const scope = `${run}:abandoned`;
    const key = 'stale-key';
    await prisma.idempotencyRecord.create({
      data: {
        scope, key, requestHash: createHash('sha256').update('null').digest('hex'),
        state: 'IN_PROGRESS', createdAt: new Date(Date.now() - 121_000), expiresAt: new Date(Date.now() + 60_000),
      },
    });
    let executions = 0;
    const handler = async () => ({ status: 201, body: { executions: ++executions } });
    await expect(withIdempotency(scope, key, { changed: true }, handler)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    const results = await Promise.all(
      [1, 2].map(() => withIdempotency(scope, key, null, handler).catch((error: unknown) => error)),
    );
    expect(executions).toBe(1);
    expect(results).toContainEqual({ status: 201, body: { executions: 1 } });
    for (const result of results) {
      if (result instanceof Error) expect(result).toMatchObject({ code: 'REQUEST_IN_PROGRESS' });
      else expect(result).toEqual({ status: 201, body: { executions: 1 } });
    }
  });

  it('rolls back an old owner that loses its claim while it is executing', async () => {
    const held = holdHandler('expired-owner');
    const countBefore = await prisma.notification.count({ where: { template: run } });
    const original = post('expired-owner');
    const [old, replacement] = await Promise.all([
      original,
      Promise.race([held.ready, original.then((res) => { throw new Error(`Original request completed early: ${res.statusCode}`); })])
        .then(async () => {
          await prisma.idempotencyRecord.update({
            where: { scope_key: { scope, key: 'key-expired-owner' } },
            data: { expiresAt: new Date(0) },
          });
          return post('expired-owner', { amounts: { c: 3 } });
        }).finally(held.release),
    ]);
    expect(old.statusCode, old.body).toBe(409);
    expect(replacement.statusCode, replacement.body).toBe(201);
    expect(await prisma.notification.count({ where: { template: run } })).toBe(countBefore + 1);
    expect(await prisma.auditLog.count({ where: { entityType: run, action: 'expired-owner' } })).toBe(1);
    expect((await post('expired-owner', { amounts: { c: 3 } })).json().data).toEqual(replacement.json().data);
  });

  it('sweeps expired keys in the background, preserves live records, and stops on close', async () => {
    const scope = `${run}:cleanup`;
    const records = [
      { key: 'expired-completed', state: 'COMPLETED', expiresAt: new Date(0) },
      { key: 'expired-abandoned', state: 'IN_PROGRESS', expiresAt: new Date(0) },
      { key: 'live-record', state: 'IN_PROGRESS', expiresAt: new Date(Date.now() + 60_000) },
    ] as const;
    await prisma.idempotencyRecord.createMany({ data: records.map((record) => ({ ...record, scope, requestHash: '' })) });

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const schedule = vi.spyOn(globalThis, 'setInterval');
    const cancel = vi.spyOn(globalThis, 'clearInterval');
    const hour = 60 * 60 * 1000;
    const cleaner = buildApp();
    try {
      await cleaner.ready();
      const scheduled = schedule.mock.calls.findIndex(([, delay]) => delay === hour);
      expect(scheduled).toBeGreaterThanOrEqual(0);
      const timer = schedule.mock.results[scheduled]?.value;
      await vi.advanceTimersByTimeAsync(hour);
      await cleaner.close();
      expect(cancel).toHaveBeenCalledWith(timer);
    } finally {
      try {
        await cleaner.close();
      } finally {
        schedule.mockRestore();
        cancel.mockRestore();
        vi.useRealTimers();
      }
    }
    expect(await prisma.idempotencyRecord.findMany({ where: { scope }, select: { key: true } }))
      .toEqual([{ key: 'live-record' }]);
  });
});
