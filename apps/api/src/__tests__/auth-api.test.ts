import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { RouteDef } from '@udaan/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { getConfig } from '../lib/config';
import { requireAuth, requireMerchantCustomer, requireRole } from '../lib/auth';
import { route } from '../lib/route';
import { prisma } from '../lib/db';
import { loginWithPhone } from '../modules/auth/service';
import { hasDatabase } from './test-db';

const TIMEOUT = 30_000;

describe.skipIf(!hasDatabase)('auth API', () => {
  const run = randomUUID().replace(/\D/g, '').slice(0, 6).padEnd(6, '0');
  const phone = (n: number) => `+9197${run}${String(n).padStart(2, '0')}`;
  const P = {
    merchantA: phone(1),
    merchantB: phone(2),
    customerA: phone(3), // has a login
    customerB: phone(4), // has a login
    fresh: phone(5), // added by a shop, never logged in
    race: phone(6), // never logged in, two first logins at once
    unknown: phone(7),
    limited: phone(8),
  };
  const otp = () => getConfig().DEV_OTP;
  const logs: string[] = [];
  let app: FastifyInstance;
  let khataA = '';
  let khataB = '';

  beforeAll(async () => {
    const mk = async (p: string, shop: string) => {
      const user = await prisma.user.create({ data: { phone: p, role: 'MERCHANT', name: shop } });
      return prisma.merchant.create({ data: { userId: user.id, shopName: shop, city: 'Test', qrCode: `upi://test/${run}/${p}` } });
    };
    const mA = await mk(P.merchantA, 'Shop A');
    const mB = await mk(P.merchantB, 'Shop B');
    const cust = async (p: string, withLogin: boolean) => {
      const user = withLogin ? await prisma.user.create({ data: { phone: p, role: 'CUSTOMER', name: `Cust ${p}` } }) : null;
      return prisma.customer.create({ data: { phone: p, name: `Cust ${p}`, userId: user?.id ?? null } });
    };
    const cA = await cust(P.customerA, true);
    const cB = await cust(P.customerB, true);
    await cust(P.fresh, false);
    await cust(P.race, false);
    khataA = (await prisma.merchantCustomer.create({ data: { merchantId: mA.id, customerId: cA.id, displayName: 'A' } })).id;
    khataB = (await prisma.merchantCustomer.create({ data: { merchantId: mB.id, customerId: cB.id, displayName: 'B' } })).id;

    const sink = new Writable({
      write(chunk, _enc, cb) {
        logs.push(chunk.toString());
        cb();
      },
    });
    process.env.LOG_LEVEL = 'info';
    app = buildApp({ logStream: sink });
    // Probe routes standing in for the khata routes of #5, so the guards are tested end to end.
    app.get('/test/khata/:id', { preHandler: [requireAuth, requireMerchantCustomer((r) => (r.params as { id: string }).id)] }, async () => ({ ok: true }));
    app.get('/test/merchant-only', { preHandler: [requireAuth, requireRole('MERCHANT')] }, async () => ({ ok: true }));
    // A contract route whose handler leaks an extra field, to prove route() catches it.
    const leaky: RouteDef = {
      method: 'GET', path: '/test/leaky', summary: 'test', owner: 'Aspirant200715', issue: 3, caller: 'public',
      idempotent: false, response: z.object({ id: z.string(), nested: z.object({ ok: z.boolean() }) }),
    };
    route(app, leaky, async () => ({ id: 'x', nested: { ok: true, internal: 'leak' } }) as never);
    route(app, { ...leaky, path: '/test/clean' }, async () => ({ id: 'x', nested: { ok: true } }));
    await app.ready();
  }, TIMEOUT);

  afterAll(async () => {
    await app?.close();
    const phones = Object.values(P);
    await prisma.merchantCustomer.deleteMany({ where: { id: { in: [khataA, khataB].filter(Boolean) } } });
    await prisma.merchant.deleteMany({ where: { user: { phone: { in: phones } } } });
    await prisma.customer.deleteMany({ where: { phone: { in: phones } } });
    await prisma.user.deleteMany({ where: { phone: { in: phones } } });
  }, TIMEOUT);

  // Each call gets its own client IP unless one is given, so the per-IP OTP cap only bites where a test means it to.
  let ipSeq = 0;
  const nextIp = () => `10.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}.1`;
  const post = (url: string, payload: Record<string, unknown>, ip = nextIp()) =>
    app.inject({ method: 'POST', url, payload, remoteAddress: ip });
  const get = (url: string, token?: string) =>
    app.inject({ method: 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {} });

  async function login(p: string) {
    expect((await post('/v1/auth/otp/request', { phone: p })).statusCode).toBe(200);
    const res = await post('/v1/auth/otp/verify', { phone: p, otp: otp() });
    expect(res.statusCode, res.body).toBe(200);
    return res.json().data as { token: string; merchantId: string | null; customerId: string | null; user: { id: string; role: string } };
  }

  it('logs a merchant in and puts merchantId in the session', async () => {
    const s = await login(P.merchantA);
    expect(s.user.role).toBe('MERCHANT');
    expect(s.merchantId).toBeTruthy();
    expect(s.customerId).toBeNull();
  });

  it('rejects a wrong OTP and an OTP that was never requested', async () => {
    await post('/v1/auth/otp/request', { phone: P.merchantB });
    const wrong = await post('/v1/auth/otp/verify', { phone: P.merchantB, otp: '000000' });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });

    const never = await post('/v1/auth/otp/verify', { phone: P.customerB, otp: otp() });
    expect(never.statusCode).toBe(401);
  });

  it('validates input with the shared schemas', async () => {
    const res = await post('/v1/auth/otp/request', { phone: '12345' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  it('has no account for an unknown number', async () => {
    await post('/v1/auth/otp/request', { phone: P.unknown });
    const res = await post('/v1/auth/otp/verify', { phone: P.unknown, otp: otp() });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toMatch(/No account/);
  });

  it('creates and links a login the first time a khata customer signs in, and reuses it after', async () => {
    const first = await login(P.fresh);
    expect(first.user.role).toBe('CUSTOMER');
    expect(first.customerId).toBeTruthy();
    const second = await login(P.fresh);
    expect(second.user.id).toBe(first.user.id);
    const row = await prisma.customer.findUniqueOrThrow({ where: { phone: P.fresh } });
    expect(row.userId).toBe(first.user.id);
  });

  it('handles two first logins at the same moment without creating two users', async () => {
    const [a, b] = await Promise.all([loginWithPhone(P.race), loginWithPhone(P.race)]);
    expect(a.auth.userId).toBe(b.auth.userId);
    expect(await prisma.user.count({ where: { phone: P.race } })).toBe(1);
  });

  it('returns UNAUTHENTICATED in the envelope without a token, with a bad token and with an expired token', async () => {
    const none = await get(`/test/khata/${khataA}`);
    expect(none.statusCode).toBe(401);
    expect(none.json()).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect(none.json().requestId).toBeTruthy();

    expect((await get(`/test/khata/${khataA}`, 'not.a.jwt')).statusCode).toBe(401);

    const expired = jwt.sign({ sub: 'x', role: 'MERCHANT', mid: null, cid: null, exp: Math.floor(Date.now() / 1000) - 5 }, getConfig().JWT_SECRET, {
      algorithm: 'HS256', issuer: 'udaan-api', audience: 'udaan-app',
    });
    const res = await get(`/test/khata/${khataA}`, expired);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toMatch(/expired/);
  });

  it('lets a merchant open only its own khatas', async () => {
    const a = await login(P.merchantA);
    expect((await get(`/test/khata/${khataA}`, a.token)).statusCode).toBe(200);
    const other = await get(`/test/khata/${khataB}`, a.token);
    expect(other.statusCode).toBe(403);
    expect(other.json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect((await get(`/test/khata/${randomUUID()}`, a.token)).statusCode).toBe(404);
  });

  it('lets a customer open only their own khatas, and not merchant-only routes', async () => {
    const c = await login(P.customerA);
    expect((await get(`/test/khata/${khataA}`, c.token)).statusCode).toBe(200);
    expect((await get(`/test/khata/${khataB}`, c.token)).statusCode).toBe(403);
    expect((await get('/test/merchant-only', c.token)).statusCode).toBe(403);
  });

  it('rate-limits OTP requests per phone number, from any IP', async () => {
    const max = getConfig().OTP_RATE_LIMIT_PER_MINUTE;
    for (let i = 0; i < max; i++) expect((await post('/v1/auth/otp/request', { phone: P.limited })).statusCode).toBe(200);
    const blocked = await post('/v1/auth/otp/request', { phone: P.limited });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    // A different number is not affected.
    expect((await post('/v1/auth/otp/request', { phone: P.unknown })).statusCode).toBe(200);
  });

  it('caps OTP calls per IP even when the phone number changes every time', async () => {
    const max = getConfig().OTP_RATE_LIMIT_PER_IP_PER_MINUTE;
    const ip = '10.250.250.250';
    for (let i = 0; i < max; i++) {
      expect((await post('/v1/auth/otp/request', { phone: phone(20 + i) }, ip)).statusCode).toBe(200);
    }
    const blocked = await post('/v1/auth/otp/request', { phone: phone(20 + max) }, ip);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
  });

  it('maps body-size, content-type and malformed JSON errors to codes that match the HTTP status', async () => {
    const big = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: 'x'.repeat(1_100_000) }, remoteAddress: nextIp() });
    expect(big.statusCode).toBe(413);
    expect(big.json()).toMatchObject({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE' } });

    const text = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: 'phone', headers: { 'content-type': 'text/csv' }, remoteAddress: nextIp() });
    expect(text.statusCode).toBe(415);
    expect(text.json()).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_MEDIA_TYPE' } });

    const broken = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: '{"phone":', headers: { 'content-type': 'application/json' }, remoteAddress: nextIp() });
    expect(broken.statusCode).toBe(400);
    expect(broken.json()).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  it('fails a route whose response has fields the contract does not', async () => {
    const leaky = await get('/test/leaky');
    expect(leaky.statusCode).toBe(500);
    expect(leaky.json()).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    const clean = await get('/test/clean');
    expect(clean.statusCode).toBe(200);
    expect(clean.json()).toMatchObject({ ok: true, data: { id: 'x', nested: { ok: true } } });
  });

  it('never writes OTPs or tokens to the logs', async () => {
    const s = await login(P.customerB);
    await get(`/test/khata/${khataB}`, s.token);
    const all = logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    expect(all).not.toContain(otp());
    expect(all).not.toContain(s.token);
    expect(all).not.toContain(s.token.split('.')[2]);
  });
});
