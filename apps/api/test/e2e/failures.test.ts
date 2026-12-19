import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/db';
import { expireOffers } from '../../src/modules/credit/service';
import { MockSttProvider, NoSpeechError } from '../../src/modules/voice/provider';
import { hasDatabase } from '../../src/__tests__/test-db';
import { adminActor, client, DEMO_QR, demoPhone, resetDemo, startApp, txn, type Actor } from './harness';

const API_DIR = join(__dirname, '..', '..');

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    }).on('error', reject);
  });
}

describe.skipIf(!hasDatabase)('E2E failure suite', () => {
  let app: FastifyInstance;
  let api: ReturnType<typeof client>;
  let merchant: Actor;
  let admin: Actor;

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

  it('database down: the real server answers with a clean error and keeps running', async () => {
    const port = await freePort();
    const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: API_DIR,
      // Port 1 on loopback refuses connections: Postgres is unreachable.
      env: { ...process.env, PORT: String(port), DATABASE_URL: 'postgresql://udaan:udaan@127.0.0.1:1/udaan?connect_timeout=2', NODE_ENV: 'test', LOG_LEVEL: 'silent' },
      stdio: 'ignore',
    });
    try {
      const base = `http://127.0.0.1:${port}`;
      let health: Response | undefined;
      for (let i = 0; i < 60 && !health; i++) {
        health = await fetch(`${base}/health`).catch(() => undefined);
        if (!health) await new Promise((r) => setTimeout(r, 250));
      }
      expect(health!.status).toBe(500);
      expect((await health!.json()).error.code).toBe('INTERNAL');
      const login = await fetch(`${base}/v1/auth/otp/verify`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: demoPhone('sunita'), otp: '123456' }),
      });
      expect(login.status).toBeGreaterThanOrEqual(400);
      expect((await login.json()).ok).toBe(false);
      expect(child.exitCode).toBeNull(); // still serving
    } finally {
      child.kill();
    }
  });

  it('timeout after commit: the retried udhaar and the retried payment are each recorded once', async () => {
    const khata = await prisma.merchantCustomer.findFirstOrThrow({ where: { customer: { phone: demoPhone('ramesh') }, merchantId: merchant.merchantId } });
    const clientTxnId = txn('fail-udhaar');
    const key = randomUUID();
    const body = { merchantCustomerId: khata.id, clientTxnId, type: 'UDHAAR', amountPaise: 5_000, source: 'MANUAL' };
    const lost = await api.call('POST', '/v1/ledger/entries', merchant, body, { key, drop: true });
    expect(lost.body).toBe('');
    const retried = api.data(await api.call('POST', '/v1/ledger/entries', merchant, body, { key }));
    expect(await prisma.ledgerEntry.count({ where: { merchantCustomerId: khata.id, clientTxnId } })).toBe(1);
    expect(retried.clientTxnId).toBe(clientTxnId);

    // Same for a Postpaid purchase.
    const who = await api.login(demoPhone('kavita'));
    api.data(await api.call('POST', '/v1/auth/otp/request', null, { phone: demoPhone('kavita') }));
    const consent = api.data(await api.call('POST', '/v1/consent', who, { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: '123456' }));
    api.data(await api.call('POST', '/v1/consent/assessments', who, { consentId: consent.id }));
    const offer = api.data(await api.call('GET', '/v1/credit/offers', who)).find((o: any) => o.status === 'OFFERED');
    api.data(await api.call('POST', `/v1/credit/offers/${offer.id}/accept`, who, { kfsVersion: offer.kfs.version }));
    const payKey = randomUUID();
    const payBody = { merchantQr: DEMO_QR, amountPaise: 7_500, clientTxnId: txn('fail-pay') };
    expect((await api.call('POST', '/v1/payments', who, payBody, { key: payKey, drop: true })).body).toBe('');
    const payment = api.data(await api.call('POST', '/v1/payments', who, payBody, { key: payKey }));
    expect(payment.status).toBe('AUTHORIZED');
    const account = await prisma.postpaidAccount.findUniqueOrThrow({ where: { customerId: who.customerId } });
    expect(await prisma.paymentAttempt.count({ where: { accountId: account.id } })).toBe(1);
    expect(account.availablePaise).toBe(account.limitPaise - 7_500);
  });

  it('expired offer: refused at the deterministic boundary, then marked by the job', async () => {
    const who = await api.login(demoPhone('deepa'));
    api.data(await api.call('POST', '/v1/auth/otp/request', null, { phone: demoPhone('deepa') }));
    const consent = api.data(await api.call('POST', '/v1/consent', who, { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: '123456' }));
    api.data(await api.call('POST', '/v1/consent/assessments', who, { consentId: consent.id }));
    const offer = await prisma.creditOffer.findFirstOrThrow({ where: { customerId: who.customerId, status: 'OFFERED' } });
    // Deterministic clock: pin expiry to a fixed past instant instead of waiting 7 days.
    const expiredAt = new Date('2026-01-01T00:00:00.000Z');
    await prisma.creditOffer.update({ where: { id: offer.id }, data: { expiresAt: expiredAt } });
    const res = await api.call('POST', `/v1/credit/offers/${offer.id}/accept`, who, { kfsVersion: offer.kfsVersion });
    expect(res.json().error.code).toBe('OFFER_EXPIRED');
    expect(await prisma.postpaidAccount.count({ where: { customerId: who.customerId } })).toBe(0);
    await expireOffers(new Date(expiredAt.getTime() + 1));
    expect((await prisma.creditOffer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe('EXPIRED');
  });

  it('revoked consent: no assessment and no lender data read', async () => {
    const who = await api.login(demoPhone('manjunath'));
    api.data(await api.call('POST', '/v1/auth/otp/request', null, { phone: demoPhone('manjunath') }));
    const consent = api.data(await api.call('POST', '/v1/consent', who, { purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: '123456' }));
    api.data(await api.call('POST', `/v1/consent/${consent.id}/revoke`, who, undefined, { key: null }));
    const res = await api.call('POST', '/v1/consent/assessments', who, { consentId: consent.id });
    expect(res.json().error.code).toBe('CONSENT_REQUIRED');
    expect(await prisma.lenderAssessment.count({ where: { consentId: consent.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'LENDER_DATA_READ', entityId: consent.id } })).toBe(0);
  });

  it('failed transcription: a clear 503 and the manual entry still works', async () => {
    const spy = vi.spyOn(MockSttProvider.prototype, 'transcribe').mockRejectedValue(new Error('provider down'));
    try {
      const res = await api.call('POST', '/v1/voice/extract', merchant, {
        audioBase64: Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x80, 0x81, 0x42]).toString('base64'), mimeType: 'audio/m4a',
      }, { key: null });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('VOICE_PROVIDER_UNAVAILABLE');
    } finally {
      spy.mockRestore();
    }
    // Silence is not an outage: the shopkeeper is asked to speak again, not told the service is down.
    const silent = vi.spyOn(MockSttProvider.prototype, 'transcribe').mockRejectedValue(new NoSpeechError());
    try {
      const res = await api.call('POST', '/v1/voice/extract', merchant, {
        audioBase64: Buffer.from([0x00, 0x01, 0xff, 0xfe]).toString('base64'), mimeType: 'audio/m4a',
      }, { key: null });
      expect(res.json().error).toMatchObject({ code: 'VALIDATION_FAILED', message: expect.stringContaining("couldn't hear anything") });
    } finally {
      silent.mockRestore();
    }
    const khata = await prisma.merchantCustomer.findFirstOrThrow({ where: { customer: { phone: demoPhone('sunita') }, merchantId: merchant.merchantId } });
    const draft = api.data(await api.call('POST', '/v1/ledger/entries', merchant, {
      merchantCustomerId: khata.id, clientTxnId: txn('fail-manual'), type: 'UDHAAR', amountPaise: 34_000, source: 'MANUAL',
    }));
    expect(api.data(await api.call('POST', `/v1/ledger/entries/${draft.id}/confirm`, merchant, undefined, { key: null })).entry.status).toBe('CONFIRMED');
  });

  it('after every failure above, nothing drifted', async () => {
    expect(api.data(await api.call('GET', '/v1/ledger/consistency', admin)).drift).toEqual([]);
  });
});
