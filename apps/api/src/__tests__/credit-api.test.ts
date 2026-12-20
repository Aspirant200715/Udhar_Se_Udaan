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
import { buildKfs, expireOffers, OFFER_TTL_DAYS } from '../modules/credit/service';
import { hasDatabase } from './test-db';

const TIMEOUT = 60_000;
const OTP = '123456';
const DAY_MS = 24 * 60 * 60 * 1000;

type Customer = { id: string; phone: string; token: string };

describe.skipIf(!hasDatabase)('credit offers and Postpaid activation API', () => {
  let app: FastifyInstance;
  let otpStore: OtpStore;
  let merchantToken: string;
  let kavita: Customer;
  const customerIds: string[] = [];
  const createdCustomerIds: string[] = [];

  const tokenFor = (userId: string, role: 'MERCHANT' | 'CUSTOMER', merchantId: string | null, customerId: string | null) =>
    signToken({ userId, role, merchantId, customerId }, getConfig().JWT_SECRET, 3600).token;

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, key: string | null = randomUUID()) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}`, ...(method === 'POST' && key ? { [IDEMPOTENCY_HEADER]: key } : {}) },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const accept = (who: Customer, offerId: string, kfsVersion: string, key?: string | null) =>
    call('POST', `/v1/credit/offers/${offerId}/accept`, who.token, { kfsVersion }, key);

  /** A customer with an approved assessment and N offers written directly (no ledger history needed). */
  async function customerWithOffers(expiresInMs: number[]): Promise<{ who: Customer; offers: Array<{ id: string; kfsVersion: string }> }> {
    const phone = `+917${randomUUID().replaceAll('-', '').slice(0, 9)}`;
    const customer = await prisma.customer.create({ data: { phone, name: 'Credit test customer' } });
    customerIds.push(customer.id);
    createdCustomerIds.push(customer.id);
    const consent = await prisma.consentRecord.create({
      data: { customerId: customer.id, purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], status: 'GRANTED', otpVerifiedAt: new Date() },
    });
    const offers = [];
    for (const ms of expiresInMs) {
      const assessment = await prisma.lenderAssessment.create({
        data: { customerId: customer.id, consentId: consent.id, decision: 'APPROVED', limitPaise: 50_000, reasons: ['test'], rulesVersion: 'test' },
      });
      const kfs = buildKfs(50_000);
      const offer = await prisma.creditOffer.create({
        data: {
          customerId: customer.id, lenderAssessmentId: assessment.id, limitPaise: 50_000, kfs,
          kfsVersion: kfs.version, expiresAt: new Date(Date.now() + ms),
        },
      });
      offers.push({ id: offer.id, kfsVersion: offer.kfsVersion });
    }
    return { who: { id: customer.id, phone, token: tokenFor(randomUUID(), 'CUSTOMER', null, customer.id) }, offers };
  }

  beforeAll(async () => {
    const seeded = await seedDemoData(prisma);
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { id: seeded.merchantId } });
    merchantToken = tokenFor(merchant.userId, 'MERCHANT', merchant.id, null);
    const phone = DEMO_PROFILES.find((profile) => profile.key === 'kavita')!.phone;
    const customer = await prisma.customer.findUniqueOrThrow({ where: { phone } });
    kavita = { id: customer.id, phone, token: tokenFor(customer.userId ?? randomUUID(), 'CUSTOMER', null, customer.id) };
    customerIds.push(customer.id);
    otpStore = new OtpStore({ code: OTP, ttlSeconds: 300, maxAttempts: 5, perPhonePerMinute: 1000, maxPending: 1000 });
    app = buildApp({ otpStore });
    await app.ready();
  }, TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await prisma.postpaidAccount.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.creditOffer.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.lenderAssessment.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.consentRecord.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: createdCustomerIds } } });
  });

  it('runs consent → approval → offer with KFS → acceptance → one active account', async () => {
    otpStore.issue(kavita.phone);
    const consent = await call('POST', '/v1/consent', kavita.token, { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: OTP });
    const consentId = consent.json().data.id as string;

    const first = await call('POST', '/v1/consent/assessments', kavita.token, { consentId });
    expect(first.json().data).toMatchObject({ decision: 'APPROVED', rulesVersion: 'simulated-lender-v2' });
    expect((await call('GET', '/v1/credit/account', kavita.token)).json().error.code).toBe('NOT_FOUND');

    // A second approval supersedes the first offer: only the newest terms can be accepted.
    const second = await call('POST', '/v1/consent/assessments', kavita.token, { consentId });
    const offers = (await call('GET', '/v1/credit/offers', kavita.token)).json().data as Array<Record<string, any>>;
    expect(offers).toHaveLength(2);
    const [latest, older] = offers;
    expect(latest).toMatchObject({ status: 'OFFERED', lenderAssessmentId: second.json().data.id, limitPaise: second.json().data.limitPaise, acceptedAt: null });
    expect(older).toMatchObject({ status: 'EXPIRED', lenderAssessmentId: first.json().data.id });
    expect(latest!.kfs.limitPaise).toBe(latest!.limitPaise);
    const ttl = new Date(latest!.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(OFFER_TTL_DAYS * DAY_MS - 60_000);
    expect(ttl).toBeLessThanOrEqual(OFFER_TTL_DAYS * DAY_MS);
    expect((await accept(kavita, older!.id, older!.kfs.version)).json().error.code).toBe('OFFER_EXPIRED');

    // The customer must accept the exact KFS version they were shown.
    const stale = await accept(kavita, latest!.id, 'kfs-v0-old');
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('CONFLICT');

    const key = randomUUID();
    const ok = await accept(kavita, latest!.id, latest!.kfs.version, key);
    expect(ok.statusCode).toBe(200);
    const { offer, account } = ok.json().data;
    expect(offer).toMatchObject({ id: latest!.id, status: 'ACCEPTED', kfs: latest!.kfs });
    expect(offer.acceptedAt).not.toBeNull();
    expect(account).toMatchObject({
      customerId: kavita.id, status: 'ACTIVE', limitPaise: latest!.limitPaise, availablePaise: latest!.limitPaise, outstandingPaise: 0, dueDate: null,
    });
    expect((await call('GET', '/v1/credit/account', kavita.token)).json().data).toEqual(account);

    const acceptedAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'CREDIT_OFFER_ACCEPTED', entityId: latest!.id } });
    expect(acceptedAudit.metadata).toMatchObject({ kfsVersion: latest!.kfs.version });
    expect(await prisma.auditLog.count({ where: { action: 'POSTPAID_ACTIVATED', entityId: account.id } })).toBe(1);

    // Same key replays; a new key on an accepted offer is a state error; no second account.
    expect((await accept(kavita, latest!.id, latest!.kfs.version, key)).json().data.account.id).toBe(account.id);
    expect((await accept(kavita, latest!.id, latest!.kfs.version)).json().error.code).toBe('INVALID_STATE_TRANSITION');

    // With an account, a new approval creates no new offer.
    await call('POST', '/v1/consent/assessments', kavita.token, { consentId });
    expect((await call('GET', '/v1/credit/offers', kavita.token)).json().data).toHaveLength(2);
    expect(await prisma.postpaidAccount.count({ where: { customerId: kavita.id } })).toBe(1);
  }, TIMEOUT);

  it('activates exactly one account when the same offer is accepted in parallel', async () => {
    const { who, offers } = await customerWithOffers([DAY_MS]);
    const results = await Promise.all(Array.from({ length: 6 }, () => accept(who, offers[0]!.id, offers[0]!.kfsVersion)));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    for (const r of results.filter((x) => x.statusCode !== 200)) {
      expect(r.json().error.code).toBe('INVALID_STATE_TRANSITION');
    }
    expect(await prisma.postpaidAccount.count({ where: { customerId: who.id } })).toBe(1);
  }, TIMEOUT);

  it('activates exactly one account when two different offers are accepted in parallel', async () => {
    const { who, offers } = await customerWithOffers([DAY_MS, DAY_MS]);
    const [a, b] = await Promise.all(offers.map((o) => accept(who, o.id, o.kfsVersion)));
    const codes = [a!, b!].map((r) => (r.statusCode === 200 ? 'OK' : r.json().error.code)).sort();
    expect(codes).toEqual(['CONFLICT', 'OK']);
    expect(await prisma.postpaidAccount.count({ where: { customerId: who.id } })).toBe(1);
  }, TIMEOUT);

  it('rejects an offer past expiresAt even before the expiry job runs, then the job marks it', async () => {
    const { who, offers } = await customerWithOffers([-1_000, DAY_MS]);
    const [expired, live] = offers;
    // The row still says OFFERED, so this goes through the conditional UPDATE's expiresAt > now() check.
    expect((await prisma.creditOffer.findUniqueOrThrow({ where: { id: expired!.id } })).status).toBe('OFFERED');
    const listed = (await call('GET', '/v1/credit/offers', who.token)).json().data as Array<{ id: string; status: string }>;
    expect(listed.find((o) => o.id === expired!.id)!.status).toBe('EXPIRED');

    const res = await accept(who, expired!.id, expired!.kfsVersion);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('OFFER_EXPIRED');
    expect(await prisma.postpaidAccount.count({ where: { customerId: who.id } })).toBe(0);

    expect(await expireOffers()).toBeGreaterThanOrEqual(1);
    expect((await prisma.creditOffer.findUniqueOrThrow({ where: { id: expired!.id } })).status).toBe('EXPIRED');
    expect((await prisma.creditOffer.findUniqueOrThrow({ where: { id: live!.id } })).status).toBe('OFFERED');
    expect(await prisma.auditLog.count({ where: { action: 'CREDIT_OFFER_EXPIRED', entityId: expired!.id } })).toBe(1);
    expect((await accept(who, expired!.id, expired!.kfsVersion)).json().error.code).toBe('OFFER_EXPIRED');
  }, TIMEOUT);

  it('expires stale offers without touching accepted ones', async () => {
    const { who, offers } = await customerWithOffers([2 * DAY_MS, 3 * DAY_MS]);
    expect((await accept(who, offers[0]!.id, offers[0]!.kfsVersion)).statusCode).toBe(200);
    // Age only this customer's offers, so the job never touches other test files' data.
    await prisma.creditOffer.updateMany({ where: { customerId: who.id }, data: { expiresAt: new Date(Date.now() - DAY_MS) } });
    await expireOffers();
    const status = async (id: string) => (await prisma.creditOffer.findUniqueOrThrow({ where: { id } })).status;
    expect([await status(offers[0]!.id), await status(offers[1]!.id)]).toEqual(['ACCEPTED', 'EXPIRED']);
  }, TIMEOUT);

  it('never leaves an open offer for a customer whose account activated during a concurrent approval', async () => {
    const phone = DEMO_PROFILES.find((profile) => profile.key === 'deepa')!.phone;
    const customer = await prisma.customer.findUniqueOrThrow({ where: { phone } });
    customerIds.push(customer.id);
    const deepa = { id: customer.id, phone, token: tokenFor(customer.userId ?? randomUUID(), 'CUSTOMER', null, customer.id) };
    otpStore.issue(phone);
    const consent = await call('POST', '/v1/consent', deepa.token, { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: OTP });
    const consentId = consent.json().data.id as string;
    expect((await call('POST', '/v1/consent/assessments', deepa.token, { consentId })).json().data.decision).toBe('APPROVED');
    const [offer] = (await call('GET', '/v1/credit/offers', deepa.token)).json().data as Array<{ id: string; kfs: { version: string } }>;

    const [accepted, approved] = await Promise.all([
      accept(deepa, offer!.id, offer!.kfs.version),
      call('POST', '/v1/consent/assessments', deepa.token, { consentId }),
    ]);
    expect(approved.statusCode).toBe(200);
    const accounts = await prisma.postpaidAccount.count({ where: { customerId: deepa.id } });
    const open = await prisma.creditOffer.count({ where: { customerId: deepa.id, status: 'OFFERED' } });
    // Either order is valid, but never an account and an acceptable offer at the same time.
    if (accepted.statusCode === 200) expect([accounts, open]).toEqual([1, 0]);
    else expect([accepted.json().error.code, accounts, open]).toEqual(['OFFER_EXPIRED', 0, 1]);
  }, TIMEOUT);

  it('hides other customers\' offers and blocks merchants', async () => {
    const { offers } = await customerWithOffers([DAY_MS]);
    const { who: other } = await customerWithOffers([]);
    expect((await accept(other, offers[0]!.id, offers[0]!.kfsVersion)).json().error.code).toBe('NOT_FOUND');
    expect((await call('GET', '/v1/credit/offers', other.token)).json().data).toEqual([]);
    expect((await call('GET', '/v1/credit/offers', merchantToken)).statusCode).toBe(403);
    expect((await call('GET', '/v1/credit/account', merchantToken)).statusCode).toBe(403);
    expect((await call('POST', `/v1/credit/offers/${offers[0]!.id}/accept`, merchantToken, { kfsVersion: 'x' })).statusCode).toBe(403);
    expect((await accept(other, offers[0]!.id, offers[0]!.kfsVersion, null)).json().error.code).toBe('VALIDATION_FAILED');
  }, TIMEOUT);
});
