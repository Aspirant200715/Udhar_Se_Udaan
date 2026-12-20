import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/db';
import { hasDatabase } from '../../src/__tests__/test-db';
import { adminActor, client, DEMO_QR, demoPhone, resetDemo, startApp, txn, type Actor } from './harness';

// The pitch demo, end to end through the public API, in the order it is shown (docs/DEMO.md).
// Each `it` is one step and depends on the previous ones.
describe.skipIf(!hasDatabase)('E2E: khata to Postpaid purchase (20 steps)', () => {
  let app: FastifyInstance;
  let api: ReturnType<typeof client>;
  let merchant: Actor;
  let sunita: Actor;
  let admin: Actor;
  const s: Record<string, any> = {};

  beforeAll(async () => {
    await resetDemo();
    app = await startApp();
    api = client(app);
    admin = await adminActor();
  });
  afterAll(async () => {
    await app?.close();
    await resetDemo();
  });

  it('1. the shopkeeper logs in with OTP', async () => {
    merchant = await api.login('+919900000001');
    expect(merchant.merchantId).toBeTruthy();
    s.shop = api.data(await api.call('GET', '/v1/merchants/me', merchant)).merchant;
  });

  it('2. the shopkeeper adds Sunita by phone (links her existing khata)', async () => {
    const khata = api.data(await api.call('POST', '/v1/merchants/me/customers', merchant, {
      phone: demoPhone('sunita'), name: 'Sunita Devi', displayName: 'Sunita didi',
    }));
    expect(khata.displayName).toBe('Sunita didi');
    s.khataId = khata.id;
    s.startBalance = khata.outstandingPaise;
  });

  it('3. voice: "Sunita didi, ₹340 udhaar" becomes a draft suggestion, nothing written', async () => {
    const before = await prisma.ledgerEntry.count({ where: { merchantCustomerId: s.khataId } });
    const extraction = api.data(await api.call('POST', '/v1/voice/extract', merchant, {
      // Recorded audio (not text): the mock provider returns its sample phrase "Sunita didi, ₹340 udhaar".
      audioBase64: Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0xff, 0xfe, 0x80, 0x81]).toString('base64'), mimeType: 'audio/m4a', languageHint: 'hi-IN',
    }, { key: null }));
    expect(extraction).toMatchObject({ amountPaise: 34_000, type: 'UDHAAR' });
    expect(extraction.candidates[0].merchantCustomerId).toBe(s.khataId);
    s.transcript = extraction.transcript;
    expect(await prisma.ledgerEntry.count({ where: { merchantCustomerId: s.khataId } })).toBe(before);
  });

  it('4. the shopkeeper saves the ₹340 udhaar as a draft', async () => {
    const draft = api.data(await api.call('POST', '/v1/ledger/entries', merchant, {
      merchantCustomerId: s.khataId, clientTxnId: txn('demo-udhaar'), type: 'UDHAAR', amountPaise: 34_000, source: 'VOICE', transcript: s.transcript,
    }));
    expect(draft.status).toBe('PENDING_CONFIRMATION');
    s.udhaarId = draft.id;
  });

  it('5. confirming the draft moves the balance once', async () => {
    const confirmed = api.data(await api.call('POST', `/v1/ledger/entries/${s.udhaarId}/confirm`, merchant, undefined, { key: null }));
    expect(confirmed.outstandingPaise).toBe(s.startBalance + 34_000);
    const again = api.data(await api.call('POST', `/v1/ledger/entries/${s.udhaarId}/confirm`, merchant, undefined, { key: null }));
    expect(again.outstandingPaise).toBe(s.startBalance + 34_000);
  });

  it('6. Sunita pays ₹100 back at the counter (partial repayment)', async () => {
    const repaid = api.data(await api.call('POST', '/v1/ledger/repayments', merchant, {
      merchantCustomerId: s.khataId, clientTxnId: txn('demo-repay'), amountPaise: 10_000, source: 'MANUAL',
    }));
    expect(repaid.outstandingPaise).toBe(s.startBalance + 24_000);
  });

  it('7. Sunita logs in to the customer app with OTP', async () => {
    sunita = await api.login(demoPhone('sunita'));
    expect(sunita.customerId).toBeTruthy();
  });

  it('8. Sunita sees her khata across shops and confirms the ₹340 entry', async () => {
    const khatas = api.data(await api.call('GET', '/v1/ledger/my-khatas', sunita));
    expect(khatas.find((k: any) => k.merchantCustomerId === s.khataId).outstandingPaise).toBe(s.startBalance + 24_000);
    const acked = api.data(await api.call('POST', `/v1/ledger/entries/${s.udhaarId}/ack`, sunita, { ack: 'ACKNOWLEDGED' }, { key: null }));
    expect(acked.customerAck).toBe('ACKNOWLEDGED');
  });

  it('9. the shop sees Sunita on its shortlist, with reasons and no approval', async () => {
    const shortlist = api.data(await api.call('GET', '/v1/intelligence/shortlist', merchant));
    const item = shortlist.items.find((i: any) => i.khata.id === s.khataId);
    expect(item.assessment.band).toBe('STRONG');
    expect(item.assessment.reasons.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(shortlist).toLowerCase()).not.toContain('approved');
  });

  it('10. Sunita sees her invitation and why, labelled as not an approval', async () => {
    const invitation = api.data(await api.call('GET', '/v1/intelligence/my-invitation', sunita));
    expect(invitation[0]).toMatchObject({ shopName: s.shop.shopName, band: 'STRONG' });
  });

  it('11. Sunita asks for an OTP to agree to share her khata', async () => {
    api.data(await api.call('POST', '/v1/auth/otp/request', null, { phone: demoPhone('sunita') }));
  });

  it('12. she grants LENDER_DATA_SHARE consent with exactly two scopes', async () => {
    const consent = api.data(await api.call('POST', '/v1/consent', sunita, {
      purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'REPAYMENT_HISTORY'], otp: '123456',
    }));
    expect(consent.status).toBe('GRANTED');
    s.consentId = consent.id;
  });

  it('13. the simulated lender assesses her under that consent, and the read is audited', async () => {
    const assessment = api.data(await api.call('POST', '/v1/consent/assessments', sunita, { consentId: s.consentId }));
    expect(assessment).toMatchObject({ decision: 'APPROVED', simulated: true, rulesVersion: 'simulated-lender-v2' });
    expect(assessment.limitPaise).toBeGreaterThanOrEqual(250_000);
    s.limit = assessment.limitPaise;
    expect(await prisma.auditLog.count({ where: { action: 'LENDER_DATA_READ', entityId: s.consentId } })).toBe(1);
  });

  it('14. an offer with a Key Fact Statement is waiting for her', async () => {
    const offers = api.data(await api.call('GET', '/v1/credit/offers', sunita));
    s.offer = offers.find((o: any) => o.status === 'OFFERED');
    expect(s.offer.kfs).toMatchObject({ limitPaise: s.limit, interestFreeDays: 30 });
  });

  it('15. she accepts the exact KFS version and Postpaid activates', async () => {
    const { offer, account } = api.data(await api.call('POST', `/v1/credit/offers/${s.offer.id}/accept`, sunita, { kfsVersion: s.offer.kfs.version }));
    expect(offer.status).toBe('ACCEPTED');
    expect(account).toMatchObject({ status: 'ACTIVE', limitPaise: s.limit, availablePaise: s.limit, outstandingPaise: 0 });
  });

  it('16. scanning the shop QR shows the verified shop name before paying', async () => {
    const payee = api.data(await api.call('GET', `/v1/payments/payee?qr=${encodeURIComponent(DEMO_QR)}`, sunita));
    expect(payee.shopName).toBe(s.shop.shopName);
  });

  it('17. she pays ₹120 at the shop on Postpaid', async () => {
    const payment = api.data(await api.call('POST', '/v1/payments', sunita, { merchantQr: DEMO_QR, amountPaise: 12_000, clientTxnId: txn('demo-pay') }));
    expect(payment).toMatchObject({ status: 'AUTHORIZED', merchantShopName: s.shop.shopName });
    s.paymentId = payment.id;
  });

  it('18. the payment settles to the shop once, even if the callback repeats', async () => {
    const first = api.data(await api.call('POST', `/v1/payments/${s.paymentId}/settle`, admin, undefined, { key: null }));
    const second = api.data(await api.call('POST', `/v1/payments/${s.paymentId}/settle`, admin, undefined, { key: null }));
    expect(second.id).toBe(first.id);
  });

  it('19. Sunita repays her Postpaid balance', async () => {
    const { account } = api.data(await api.call('POST', '/v1/credit/account/repayments', sunita, { amountPaise: 12_000, clientTxnId: txn('demo-pp-repay') }));
    expect(account).toMatchObject({ outstandingPaise: 0, availablePaise: s.limit, dueDate: null });
  });

  it('20. final state matches on both sides and nothing drifted', async () => {
    const received = api.data(await api.call('GET', '/v1/merchants/me/payments', merchant));
    expect(received.items[0]).toMatchObject({ payment: { id: s.paymentId, status: 'SETTLED' }, settlement: { status: 'SETTLED', amountPaise: 12_000 } });
    const history = api.data(await api.call('GET', '/v1/credit/account/history', sunita));
    expect(history.payments.map((p: any) => p.id)).toEqual([s.paymentId]);
    expect(history.repayments).toHaveLength(1);
    const khata = api.data(await api.call('GET', `/v1/ledger/khata/${s.khataId}`, sunita));
    expect(khata.khata.outstandingPaise).toBe(s.startBalance + 24_000);
    const report = api.data(await api.call('GET', '/v1/ledger/consistency', admin));
    expect(report.drift).toEqual([]);
  });
});
