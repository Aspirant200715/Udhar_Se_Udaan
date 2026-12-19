import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDEMPOTENCY_HEADER } from '@udaan/shared';
import { DEMO_PROFILES, seedDemoData } from '../../prisma/seed-data';
import { buildApp } from '../app';
import { getConfig } from '../lib/config';
import { prisma } from '../lib/db';
import { signToken } from '../lib/jwt';
import { OtpStore } from '../modules/auth/otp-store';
import { MAX_LIMIT_PAISE, MIN_LIMIT_PAISE } from '../modules/consent/lender';
import { hasDatabase } from './test-db';

const TIMEOUT = 60_000;
const OTP = '123456';
const ALL_SCOPES = ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'];

type Customer = { id: string; phone: string; token: string };

describe.skipIf(!hasDatabase)('consent and simulated lender API', () => {
  let app: FastifyInstance;
  let otpStore: OtpStore;
  let merchantToken: string;
  const customers: Record<string, Customer> = {};
  const extraKhataIds: string[] = [];
  const extraMerchantIds: string[] = [];
  const extraUserIds: string[] = [];

  const tokenFor = (userId: string, role: 'MERCHANT' | 'CUSTOMER', merchantId: string | null, customerId: string | null) =>
    signToken({ userId, role, merchantId, customerId }, getConfig().JWT_SECRET, 3600).token;

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, key: string | null = randomUUID()) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}`, ...(method === 'POST' && key ? { [IDEMPOTENCY_HEADER]: key } : {}) },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });

  const grant = (who: Customer, scope = ALL_SCOPES, otp = OTP, key?: string) => {
    if (otp === OTP) otpStore.issue(who.phone);
    return call('POST', '/v1/consent', who.token, { purpose: 'LENDER_DATA_SHARE', scope, otp }, key);
  };
  const assess = (who: Customer, consentId: string, key?: string, extra: object = {}) =>
    call('POST', '/v1/consent/assessments', who.token, { consentId, ...extra }, key);
  const revoke = (who: Customer, consentId: string) => call('POST', `/v1/consent/${consentId}/revoke`, who.token, undefined, null);
  const grantedId = async (who: Customer, scope = ALL_SCOPES) => {
    const res = await grant(who, scope);
    expect(res.statusCode).toBe(200);
    return res.json().data.id as string;
  };

  beforeAll(async () => {
    const seeded = await seedDemoData(prisma);
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { id: seeded.merchantId } });
    merchantToken = tokenFor(merchant.userId, 'MERCHANT', merchant.id, null);
    for (const key of ['sunita', 'savita', 'ramesh']) {
      const phone = DEMO_PROFILES.find((profile) => profile.key === key)!.phone;
      const customer = await prisma.customer.findUniqueOrThrow({ where: { phone } });
      customers[key] = { id: customer.id, phone, token: tokenFor(customer.userId ?? randomUUID(), 'CUSTOMER', null, customer.id) };
    }
    otpStore = new OtpStore({ code: OTP, ttlSeconds: 300, maxAttempts: 5, perPhonePerMinute: 1000, maxPending: 1000 });
    app = buildApp({ otpStore });
    await app.ready();
  }, TIMEOUT);

  afterAll(async () => {
    await app?.close();
    const ids = Object.values(customers).map((c) => c.id);
    const consents = await prisma.consentRecord.findMany({ where: { customerId: { in: ids } }, select: { id: true } });
    await prisma.auditLog.deleteMany({ where: { entityType: 'ConsentRecord', entityId: { in: consents.map((c) => c.id) } } });
    const accountIds = (await prisma.postpaidAccount.findMany({ where: { customerId: { in: ids } }, select: { id: true } })).map((a) => a.id);
    await prisma.merchantSettlement.deleteMany({ where: { payment: { accountId: { in: accountIds } } } });
    await prisma.paymentAttempt.deleteMany({ where: { accountId: { in: accountIds } } });
    await prisma.postpaidRepayment.deleteMany({ where: { accountId: { in: accountIds } } });
    await prisma.postpaidAccount.deleteMany({ where: { id: { in: accountIds } } });
    await prisma.creditOffer.deleteMany({ where: { customerId: { in: ids } } });
    await prisma.lenderAssessment.deleteMany({ where: { customerId: { in: ids } } });
    await prisma.consentRecord.deleteMany({ where: { customerId: { in: ids } } });
    await prisma.merchantCustomer.deleteMany({ where: { id: { in: extraKhataIds } } });
    if (customers.twoShop) await prisma.customer.deleteMany({ where: { id: customers.twoShop.id } });
    await prisma.merchant.deleteMany({ where: { id: { in: extraMerchantIds } } });
    await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
  });

  it('grants consent only with a valid, unused OTP and never answers UNAUTHENTICATED for a bad OTP', async () => {
    const sunita = customers.sunita!;
    const noChallenge = await call('POST', '/v1/consent', sunita.token, { purpose: 'LENDER_DATA_SHARE', scope: ALL_SCOPES, otp: OTP });
    expect(noChallenge.statusCode).toBe(400);
    expect(noChallenge.json().error.code).toBe('VALIDATION_FAILED');

    otpStore.issue(sunita.phone);
    const wrong = await grant(sunita, ALL_SCOPES, '000000');
    expect(wrong.json().error.code).toBe('VALIDATION_FAILED');

    const ok = await grant(sunita);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data).toMatchObject({ customerId: sunita.id, purpose: 'LENDER_DATA_SHARE', status: 'GRANTED', scope: ALL_SCOPES, revokedAt: null });

    // The challenge was consumed: the same code without a new request fails.
    const reused = await call('POST', '/v1/consent', sunita.token, { purpose: 'LENDER_DATA_SHARE', scope: ALL_SCOPES, otp: OTP });
    expect(reused.json().error.code).toBe('VALIDATION_FAILED');

    const audits = await prisma.auditLog.count({ where: { action: 'CONSENT_GRANTED', entityId: ok.json().data.id } });
    expect(audits).toBe(1);
  }, TIMEOUT);

  it('rejects other purposes, empty and duplicate scopes', async () => {
    const sunita = customers.sunita!;
    for (const body of [
      { purpose: 'MARKETING', scope: ALL_SCOPES, otp: OTP },
      { purpose: 'LENDER_DATA_SHARE', scope: [], otp: OTP },
      { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'KHATA_SUMMARY'], otp: OTP },
    ]) {
      const res = await call('POST', '/v1/consent', sunita.token, body);
      expect(res.json().error.code).toBe('VALIDATION_FAILED');
    }
  }, TIMEOUT);

  it('replays a grant for the same idempotency key without a second OTP or a second record', async () => {
    const sunita = customers.sunita!;
    const key = randomUUID();
    const first = await grant(sunita, ALL_SCOPES, OTP, key);
    const replay = await call('POST', '/v1/consent', sunita.token, { purpose: 'LENDER_DATA_SHARE', scope: ALL_SCOPES, otp: OTP }, key);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().data.id).toBe(first.json().data.id);
  }, TIMEOUT);

  it('keeps one active consent per purpose: a new grant supersedes the old one', async () => {
    const sunita = customers.sunita!;
    const oldId = await grantedId(sunita);
    const newId = await grantedId(sunita);
    const list = await call('GET', '/v1/consent', sunita.token);
    const records = list.json().data as Array<{ id: string; status: string }>;
    expect(records[0]!.id).toBe(newId);
    expect(records.filter((r) => r.status === 'GRANTED').map((r) => r.id)).toEqual([newId]);
    expect(records.find((r) => r.id === oldId)!.status).toBe('REVOKED');

    const oldAssessment = await assess(sunita, oldId);
    expect(oldAssessment.json().error.code).toBe('CONSENT_REQUIRED');
  }, TIMEOUT);

  it('assesses under valid consent, labels it simulated and audits the data read', async () => {
    const sunita = customers.sunita!;
    const consentId = await grantedId(sunita);
    const res = await assess(sunita, consentId);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ customerId: sunita.id, consentId, decision: 'APPROVED', simulated: true });
    expect(data.limitPaise).toBeGreaterThanOrEqual(MIN_LIMIT_PAISE);
    expect(data.limitPaise).toBeLessThanOrEqual(MAX_LIMIT_PAISE);
    expect(data.reasons[0]).toMatch(/^Simulated lender/);

    const reads = await prisma.auditLog.findMany({ where: { action: 'LENDER_DATA_READ', entityId: consentId } });
    expect(reads).toHaveLength(1);
    // Exact khata counts are checked with a dedicated customer below; other files add Sunita khatas in parallel.
    expect(reads[0]!.metadata).toMatchObject({ lenderAssessmentId: data.id, scopesRead: ALL_SCOPES, khataCount: expect.any(Number) });
  }, TIMEOUT);

  it('refers a thin file with limit 0 and ignores client-supplied decision or limit', async () => {
    const savita = customers.savita!;
    const consentId = await grantedId(savita);
    const res = await assess(savita, consentId, undefined, { decision: 'APPROVED', limitPaise: MAX_LIMIT_PAISE, simulated: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ decision: 'REFER', limitPaise: 0, simulated: true });
  }, TIMEOUT);

  it('requires the scopes the lender reads', async () => {
    const sunita = customers.sunita!;
    const consentId = await grantedId(sunita, ['KHATA_SUMMARY', 'UPI_HISTORY']);
    const res = await assess(sunita, consentId);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('CONSENT_REQUIRED');
    expect(await prisma.auditLog.count({ where: { action: 'LENDER_DATA_READ', entityId: consentId } })).toBe(0);
  }, TIMEOUT);

  it('revokes immediately, keeps the first revokedAt on repeat, and blocks later assessments', async () => {
    const sunita = customers.sunita!;
    const consentId = await grantedId(sunita);
    const first = await revoke(sunita, consentId);
    expect(first.statusCode).toBe(200);
    expect(first.json().data.status).toBe('REVOKED');
    const again = await revoke(sunita, consentId);
    expect(again.json().data.revokedAt).toBe(first.json().data.revokedAt);
    expect(await prisma.auditLog.count({ where: { action: 'CONSENT_REVOKED', entityId: consentId } })).toBe(1);

    const res = await assess(sunita, consentId);
    expect(res.json().error.code).toBe('CONSENT_REQUIRED');
    expect(await prisma.lenderAssessment.count({ where: { consentId } })).toBe(0);
  }, TIMEOUT);

  it('hides other customers\' consents and blocks merchants', async () => {
    const consentId = await grantedId(customers.sunita!);
    const ramesh = customers.ramesh!;
    expect((await assess(ramesh, consentId)).json().error.code).toBe('NOT_FOUND');
    expect((await revoke(ramesh, consentId)).json().error.code).toBe('NOT_FOUND');
    // No consent record at all is NOT_FOUND; CONSENT_REQUIRED means a record exists but is revoked or too narrow.
    expect((await assess(ramesh, randomUUID())).json().error.code).toBe('NOT_FOUND');
    expect((await call('GET', '/v1/consent', ramesh.token)).json().data.some((c: { id: string }) => c.id === consentId)).toBe(false);

    expect((await call('GET', '/v1/consent', merchantToken)).statusCode).toBe(403);
    expect((await call('POST', '/v1/consent/assessments', merchantToken, { consentId })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/consent' })).statusCode).toBe(401);

    const missingKey = await call('POST', '/v1/consent/assessments', customers.sunita!.token, { consentId }, null);
    expect(missingKey.json().error.code).toBe('VALIDATION_FAILED');
  }, TIMEOUT);

  it('reads every khata of a customer who shops at two merchants', async () => {
    // Two fresh shops and a dedicated customer: the seeded merchant's khata list and Sunita's khata
    // count are asserted by other test files running in parallel.
    const suffix = randomUUID().replaceAll('-', '').slice(0, 8);
    const shopIds: string[] = [];
    for (const n of [1, 2]) {
      const user = await prisma.user.create({ data: { phone: `+918${n}${suffix}`, role: 'MERCHANT', name: `Consent test shop ${n}` } });
      extraUserIds.push(user.id);
      const shop = await prisma.merchant.create({
        data: { userId: user.id, shopName: `Consent test shop ${n}`, city: 'Test', qrCode: `upi://test/consent/${n}${suffix}` },
      });
      shopIds.push(shop.id);
    }
    extraMerchantIds.push(...shopIds);
    const phone = `+917${suffix}0`;
    const customer = await prisma.customer.create({ data: { phone, name: 'Two-shop customer' } });
    customers.twoShop = { id: customer.id, phone, token: tokenFor(randomUUID(), 'CUSTOMER', null, customer.id) };
    const twoShop = customers.twoShop;
    const both = await prisma.merchantCustomer.createManyAndReturn({
      data: shopIds.map((merchantId) => ({ merchantId, customerId: customer.id, displayName: 'Two-shop customer' })),
    });
    extraKhataIds.push(...both.map((k) => k.id));

    const consentId = await grantedId(twoShop);
    const res = await assess(twoShop, consentId);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ decision: 'REFER', limitPaise: 0 });
    const read = await prisma.auditLog.findFirstOrThrow({ where: { action: 'LENDER_DATA_READ', entityId: consentId } });
    expect(read.metadata).toMatchObject({ khataCount: 2 });
  }, TIMEOUT);

  it('grants with an OTP requested through the real login endpoint (one shared OtpStore)', async () => {
    const ramesh = customers.ramesh!;
    const requested = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: ramesh.phone } });
    expect(requested.statusCode).toBe(200);
    const res = await call('POST', '/v1/consent', ramesh.token, { purpose: 'LENDER_DATA_SHARE', scope: ALL_SCOPES, otp: OTP });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('GRANTED');
  }, TIMEOUT);

  it('never lets an assessment slip past a concurrent revoke', async () => {
    const sunita = customers.sunita!;
    for (let round = 0; round < 5; round++) {
      const consentId = await grantedId(sunita);
      const results = await Promise.all([
        assess(sunita, consentId),
        assess(sunita, consentId),
        revoke(sunita, consentId),
        assess(sunita, consentId),
      ]);
      const [a, b, revoked, c] = results;
      expect(revoked!.statusCode).toBe(200);
      const succeeded = [a, b, c].filter((r) => r!.statusCode === 200);
      for (const r of [a, b, c]) {
        if (r!.statusCode !== 200) expect(r!.json().error.code).toBe('CONSENT_REQUIRED');
      }
      // Every assessment that exists committed before the revoke and has exactly one audit row.
      const rows = await prisma.lenderAssessment.findMany({ where: { consentId } });
      expect(rows).toHaveLength(succeeded.length);
      expect(await prisma.auditLog.count({ where: { action: 'LENDER_DATA_READ', entityId: consentId } })).toBe(rows.length);
      const after = await assess(sunita, consentId);
      expect(after.json().error.code).toBe('CONSENT_REQUIRED');
    }
  }, TIMEOUT);
});
