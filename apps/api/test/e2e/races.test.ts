import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/db';
import { hasDatabase } from '../../src/__tests__/test-db';
import { adminActor, client, DEMO_QR, demoPhone, resetDemo, startApp, txn, type Actor } from './harness';

// Cross-domain races, through the public API on real demo customers. Each ends with zero drift.
describe.skipIf(!hasDatabase)('E2E race suite', () => {
  let app: FastifyInstance;
  let api: ReturnType<typeof client>;
  let merchant: Actor;
  let admin: Actor;

  /** Consent → APPROVED assessment → open offer, through the API. */
  async function offerFor(key: string) {
    const who = await api.login(demoPhone(key));
    api.data(await api.call('POST', '/v1/auth/otp/request', null, { phone: demoPhone(key) }));
    const consent = api.data(await api.call('POST', '/v1/consent', who, { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: '123456' }));
    const assessment = api.data(await api.call('POST', '/v1/consent/assessments', who, { consentId: consent.id }));
    expect(assessment.decision).toBe('APPROVED');
    const offer = api.data(await api.call('GET', '/v1/credit/offers', who)).find((o: any) => o.status === 'OFFERED');
    return { who, consentId: consent.id as string, offer };
  }

  async function expectNoDrift() {
    expect(api.data(await api.call('GET', '/v1/ledger/consistency', admin)).drift).toEqual([]);
  }

  beforeAll(async () => {
    await resetDemo();
    app = await startApp();
    api = client(app);
    admin = await adminActor();
    merchant = await api.login('+919900000001');
  });
  afterAll(async () => {
    await app?.close();
    await resetDemo();
  });

  it('identical khata repayments sent in parallel record one repayment', async () => {
    const khata = (await prisma.merchantCustomer.findFirstOrThrow({ where: { customer: { phone: demoPhone('ramesh') }, merchantId: merchant.merchantId } }));
    const clientTxnId = txn('race-repay');
    const results = await Promise.all(Array.from({ length: 4 }, () =>
      api.call('POST', '/v1/ledger/repayments', merchant, { merchantCustomerId: khata.id, clientTxnId, amountPaise: 5_000, source: 'MANUAL' })));
    expect(results.some((r) => r.statusCode === 200)).toBe(true);
    expect(await prisma.ledgerEntry.count({ where: { merchantCustomerId: khata.id, clientTxnId } })).toBe(1);
    const after = await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khata.id } });
    expect(after.outstandingPaise).toBe(khata.outstandingPaise - 5_000);
    await expectNoDrift();
  });

  it('accepting one offer twice in parallel activates one account', async () => {
    const { who, offer } = await offerFor('kavita');
    const results = await Promise.all([1, 2, 3].map(() =>
      api.call('POST', `/v1/credit/offers/${offer.id}/accept`, who, { kfsVersion: offer.kfs.version })));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(await prisma.postpaidAccount.count({ where: { customerId: who.customerId } })).toBe(1);
  });

  it('competing purchases never spend more than the limit', async () => {
    const { who, offer } = await offerFor('deepa');
    api.data(await api.call('POST', `/v1/credit/offers/${offer.id}/accept`, who, { kfsVersion: offer.kfs.version }));
    const limit = offer.limitPaise as number;
    const amount = Math.floor(limit / 2) + 100; // any two together exceed the limit
    const results = await Promise.all([1, 2, 3].map(() =>
      api.call('POST', '/v1/payments', who, { merchantQr: DEMO_QR, amountPaise: amount, clientTxnId: txn('race-pay') })));
    const statuses = results.map((r) => api.data(r).status).sort();
    expect(statuses).toEqual(['AUTHORIZED', 'FAILED', 'FAILED']);
    const account = await prisma.postpaidAccount.findUniqueOrThrow({ where: { customerId: who.customerId } });
    expect(account.availablePaise).toBe(limit - amount);
    await expectNoDrift();
  });

  it('duplicate settlement callbacks create one settlement', async () => {
    const account = await prisma.postpaidAccount.findFirstOrThrow({ where: { customer: { phone: demoPhone('deepa') } } });
    const payment = await prisma.paymentAttempt.findFirstOrThrow({ where: { accountId: account.id, status: 'AUTHORIZED' } });
    const results = await Promise.all(Array.from({ length: 5 }, () => api.call('POST', `/v1/payments/${payment.id}/settle`, admin, undefined, { key: null })));
    expect(new Set(results.map((r) => api.data(r).id)).size).toBe(1);
    expect(await prisma.merchantSettlement.count({ where: { paymentAttemptId: payment.id } })).toBe(1);
    await expectNoDrift();
  });

  it('a revoke racing lender assessments lets none slip through after it', async () => {
    const who = await api.login(demoPhone('lakshmi'));
    api.data(await api.call('POST', '/v1/auth/otp/request', null, { phone: demoPhone('lakshmi') }));
    const consent = api.data(await api.call('POST', '/v1/consent', who, { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: '123456' }));
    const results = await Promise.all([
      api.call('POST', '/v1/consent/assessments', who, { consentId: consent.id }),
      api.call('POST', `/v1/consent/${consent.id}/revoke`, who, undefined, { key: null }),
      api.call('POST', '/v1/consent/assessments', who, { consentId: consent.id }),
    ]);
    const assessed = [results[0]!, results[2]!].filter((r) => r.statusCode === 200).length;
    expect(await prisma.lenderAssessment.count({ where: { consentId: consent.id } })).toBe(assessed);
    expect(await prisma.auditLog.count({ where: { action: 'LENDER_DATA_READ', entityId: consent.id } })).toBe(assessed);
    const after = await api.call('POST', '/v1/consent/assessments', who, { consentId: consent.id });
    expect(after.json().error.code).toBe('CONSENT_REQUIRED');
  });
});
