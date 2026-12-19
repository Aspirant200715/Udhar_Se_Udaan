import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDEMPOTENCY_HEADER } from '@udaan/shared';
import { buildApp } from '../app';
import { getConfig } from '../lib/config';
import { prisma } from '../lib/db';
import { signToken } from '../lib/jwt';
import { buildKfs } from '../modules/credit/service';
import { hasDatabase } from './test-db';

const TIMEOUT = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

type Who = { token: string };
type Buyer = Who & { customerId: string; accountId: string };

describe.skipIf(!hasDatabase)('Postpaid payments, settlement and repayment API', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let shop: Who & { id: string; qr: string };
  let otherShop: Who & { id: string };
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const merchantIds: string[] = [];

  const tokenFor = (userId: string, role: 'MERCHANT' | 'CUSTOMER' | 'ADMIN', merchantId: string | null, customerId: string | null) =>
    signToken({ userId, role, merchantId, customerId }, getConfig().JWT_SECRET, 3600).token;
  const suffix = () => randomUUID().replaceAll('-', '').slice(0, 9);

  const call = (method: 'GET' | 'POST', url: string, who: Who, payload?: unknown, key: string | null = randomUUID()) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${who.token}`, ...(key && method === 'POST' ? { [IDEMPOTENCY_HEADER]: key } : {}) },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const pay = (buyer: Buyer, amountPaise: number, opts: { key?: string; clientTxnId?: string; qr?: string } = {}) =>
    call('POST', '/v1/payments', buyer, {
      merchantQr: opts.qr ?? shop.qr, amountPaise, clientTxnId: opts.clientTxnId ?? `pay-${randomUUID()}`,
    }, opts.key);
  const repay = (buyer: Buyer, amountPaise: number, opts: { key?: string; clientTxnId?: string } = {}) =>
    call('POST', '/v1/credit/account/repayments', buyer, { amountPaise, clientTxnId: opts.clientTxnId ?? `rep-${randomUUID()}` }, opts.key);
  const settle = (id: string, who: Who = { token: adminToken }) => call('POST', `/v1/payments/${id}/settle`, who, undefined, null);
  const reverse = (id: string, who: Who = { token: adminToken }) => call('POST', `/v1/payments/${id}/reverse`, who, undefined, null);
  const account = (buyer: Buyer) => prisma.postpaidAccount.findUniqueOrThrow({ where: { id: buyer.accountId } });

  async function makeShop(): Promise<Who & { id: string; qr: string }> {
    const s = suffix();
    const user = await prisma.user.create({ data: { phone: `+918${s}`, role: 'MERCHANT', name: 'Payments test shop' } });
    userIds.push(user.id);
    const qr = `upi://pay?pa=paytest${s}@demo`;
    const merchant = await prisma.merchant.create({ data: { userId: user.id, shopName: `Pay shop ${s}`, city: 'Test', qrCode: qr } });
    merchantIds.push(merchant.id);
    return { id: merchant.id, qr, token: tokenFor(user.id, 'MERCHANT', merchant.id, null) };
  }

  /** A customer with an ACTIVE Postpaid account, built from the real offer chain rows. */
  async function makeBuyer(limitPaise = 50_000): Promise<Buyer> {
    const customer = await prisma.customer.create({ data: { phone: `+917${suffix()}`, name: 'Payments test buyer' } });
    customerIds.push(customer.id);
    const consent = await prisma.consentRecord.create({
      data: { customerId: customer.id, purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY'], status: 'GRANTED', otpVerifiedAt: new Date() },
    });
    const assessment = await prisma.lenderAssessment.create({
      data: { customerId: customer.id, consentId: consent.id, decision: 'APPROVED', limitPaise, reasons: ['test'], rulesVersion: 'test' },
    });
    const kfs = buildKfs(limitPaise);
    const offer = await prisma.creditOffer.create({
      data: {
        customerId: customer.id, lenderAssessmentId: assessment.id, limitPaise, kfs, kfsVersion: kfs.version,
        status: 'ACCEPTED', acceptedAt: new Date(), expiresAt: new Date(Date.now() + DAY_MS),
      },
    });
    const acct = await prisma.postpaidAccount.create({
      data: { customerId: customer.id, offerId: offer.id, limitPaise, availablePaise: limitPaise },
    });
    return { customerId: customer.id, accountId: acct.id, token: tokenFor(randomUUID(), 'CUSTOMER', null, customer.id) };
  }

  async function expectNoDrift(buyer: Buyer) {
    const res = await call('GET', '/v1/ledger/consistency', { token: adminToken });
    const drift = (res.json().data.drift as Array<{ entityId: string }>).filter((d) => d.entityId === buyer.accountId);
    expect(drift).toEqual([]);
    const a = await account(buyer);
    expect(a.availablePaise).toBe(a.limitPaise - a.outstandingPaise);
  }

  beforeAll(async () => {
    const admin = await prisma.user.create({ data: { phone: `+916${suffix()}`, role: 'ADMIN', name: 'Payments test admin' } });
    userIds.push(admin.id);
    adminToken = tokenFor(admin.id, 'ADMIN', null, null);
    shop = await makeShop();
    otherShop = await makeShop();
    app = buildApp();
    // Simulates a connection dropped after the server committed: the client gets no body.
    app.addHook('onSend', async (req, _reply, payload) => (req.headers['x-test-drop-response'] ? '' : payload));
    await app.ready();
  }, TIMEOUT);

  afterAll(async () => {
    await app?.close();
    const accounts = await prisma.postpaidAccount.findMany({ where: { customerId: { in: customerIds } }, select: { id: true } });
    const accountIds = accounts.map((a) => a.id);
    await prisma.merchantSettlement.deleteMany({ where: { merchantId: { in: merchantIds } } });
    await prisma.paymentAttempt.deleteMany({ where: { accountId: { in: accountIds } } });
    await prisma.postpaidRepayment.deleteMany({ where: { accountId: { in: accountIds } } });
    await prisma.postpaidAccount.deleteMany({ where: { id: { in: accountIds } } });
    await prisma.creditOffer.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.lenderAssessment.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.consentRecord.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.merchant.deleteMany({ where: { id: { in: merchantIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it('authorizes a QR purchase, settles it once, and repays with exact balances', async () => {
    const buyer = await makeBuyer(50_000);
    const res = await pay(buyer, 20_000);
    expect(res.statusCode).toBe(200);
    const payment = res.json().data;
    expect(payment).toMatchObject({ status: 'AUTHORIZED', amountPaise: 20_000, merchantId: shop.id, failureReason: null });
    expect(payment.merchantShopName).toMatch(/^Pay shop/);

    const view = (await call('GET', '/v1/credit/account', buyer)).json().data;
    expect(view).toMatchObject({ availablePaise: 30_000, outstandingPaise: 20_000 });
    expect(new Date(view.dueDate).getTime()).toBe(new Date(payment.createdAt).getTime() + 30 * DAY_MS);

    // Both sides can reconcile; a stranger can't see it.
    expect((await call('GET', `/v1/payments/${payment.id}`, buyer)).json().data).toEqual({ payment, settlement: null });
    expect((await call('GET', `/v1/payments/${payment.id}`, shop)).statusCode).toBe(200);
    expect((await call('GET', `/v1/payments/${payment.id}`, otherShop)).json().error.code).toBe('NOT_FOUND');
    expect((await call('GET', `/v1/payments/${payment.id}`, await makeBuyer())).json().error.code).toBe('NOT_FOUND');

    const settled = await settle(payment.id);
    expect(settled.statusCode).toBe(200);
    expect(settled.json().data).toMatchObject({ paymentAttemptId: payment.id, merchantId: shop.id, amountPaise: 20_000, status: 'SETTLED' });
    expect((await settle(payment.id)).json().data.id).toBe(settled.json().data.id);
    expect((await call('GET', `/v1/payments/${payment.id}`, shop)).json().data.payment.status).toBe('SETTLED');
    // Settlement moves no customer balance; a settled payment can't be reversed.
    expect((await account(buyer)).outstandingPaise).toBe(20_000);
    expect((await reverse(payment.id)).json().error.code).toBe('INVALID_STATE_TRANSITION');

    const key = randomUUID();
    const repaid = await repay(buyer, 5_000, { key, clientTxnId: 'rep-first-1' });
    expect(repaid.statusCode).toBe(200);
    expect(repaid.json().data.account).toMatchObject({ outstandingPaise: 15_000, availablePaise: 35_000 });
    expect((await repay(buyer, 5_000, { key, clientTxnId: 'rep-first-1' })).json().data.repayment.id).toBe(repaid.json().data.repayment.id);
    expect((await repay(buyer, 5_000, { clientTxnId: 'rep-first-1' })).json().data.repayment.id).toBe(repaid.json().data.repayment.id);
    expect((await repay(buyer, 6_000, { clientTxnId: 'rep-first-1' })).json().error.code).toBe('VALIDATION_FAILED');
    const over = await repay(buyer, 15_001);
    expect(over.statusCode).toBe(422);
    expect(over.json().error.code).toBe('OVERPAYMENT');

    const cleared = await repay(buyer, 15_000);
    expect(cleared.json().data.account).toMatchObject({ outstandingPaise: 0, availablePaise: 50_000, dueDate: null });
    expect(await prisma.postpaidRepayment.count({ where: { accountId: buyer.accountId } })).toBe(2);
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('authorizes only what fits when purchases race for the same credit', async () => {
    const buyer = await makeBuyer(50_000);
    const [a, b] = await Promise.all([pay(buyer, 30_000), pay(buyer, 30_000)]);
    const statuses = [a!, b!].map((r) => r.json().data.status).sort();
    expect(statuses).toEqual(['AUTHORIZED', 'FAILED']);
    const failed = [a!, b!].find((r) => r.json().data.status === 'FAILED')!.json().data;
    expect(failed.failureReason).toBe('INSUFFICIENT_CREDIT');
    expect((await account(buyer)).availablePaise).toBe(20_000);

    const many = await Promise.all(Array.from({ length: 8 }, () => pay(buyer, 5_000)));
    expect(many.filter((r) => r.json().data.status === 'AUTHORIZED')).toHaveLength(4);
    expect((await account(buyer)).availablePaise).toBe(0);
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('creates one payment when the same purchase is retried after a lost response', async () => {
    const buyer = await makeBuyer(50_000);
    const key = randomUUID();
    const clientTxnId = `pay-${randomUUID()}`;
    const lost = await app.inject({
      method: 'POST',
      url: '/v1/payments',
      headers: { authorization: `Bearer ${buyer.token}`, [IDEMPOTENCY_HEADER]: key, 'x-test-drop-response': '1' },
      payload: { merchantQr: shop.qr, amountPaise: 10_000, clientTxnId },
    });
    expect(lost.body).toBe('');
    // The commit happened, but the client never saw the payment id. It retries with the same key.
    const first = await pay(buyer, 10_000, { key, clientTxnId });
    expect(first.json().data.status).toBe('AUTHORIZED');
    expect(await prisma.paymentAttempt.count({ where: { accountId: buyer.accountId } })).toBe(1);
    const replay = await pay(buyer, 10_000, { key, clientTxnId });
    expect(replay.json().data).toEqual(first.json().data);
    // Key lost too: same clientTxnId under a new key still finds the same payment.
    expect((await pay(buyer, 10_000, { clientTxnId })).json().data.id).toBe(first.json().data.id);
    expect((await pay(buyer, 9_000, { clientTxnId })).json().error.code).toBe('VALIDATION_FAILED');

    const racedTxn = `pay-${randomUUID()}`;
    const raced = await Promise.all(Array.from({ length: 4 }, () => pay(buyer, 10_000, { clientTxnId: racedTxn })));
    // The account lock makes every parallel retry wait for the first and get the same payment.
    expect(raced.every((r) => r.statusCode === 200)).toBe(true);
    expect(new Set(raced.map((r) => r.json().data.id)).size).toBe(1);
    expect(await prisma.paymentAttempt.count({ where: { accountId: buyer.accountId } })).toBe(2);
    expect((await account(buyer)).availablePaise).toBe(30_000);
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('settles once under duplicate parallel callbacks', async () => {
    const buyer = await makeBuyer(50_000);
    const payment = (await pay(buyer, 12_000)).json().data;
    const results = await Promise.all(Array.from({ length: 5 }, () => settle(payment.id)));
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json().data.id)).size).toBe(1);
    expect(await prisma.merchantSettlement.count({ where: { paymentAttemptId: payment.id } })).toBe(1);
  }, TIMEOUT);

  it('reverses an authorized payment once and releases exactly its credit', async () => {
    const buyer = await makeBuyer(50_000);
    const payment = (await pay(buyer, 25_000)).json().data;
    const results = await Promise.all(Array.from({ length: 3 }, () => reverse(payment.id)));
    expect(results.map((r) => r.json().data.status)).toEqual(['REVERSED', 'REVERSED', 'REVERSED']);
    expect(await account(buyer)).toMatchObject({ availablePaise: 50_000, outstandingPaise: 0 });
    expect(await prisma.auditLog.count({ where: { action: 'PAYMENT_REVERSED', entityId: payment.id } })).toBe(1);
    expect((await settle(payment.id)).json().error.code).toBe('INVALID_STATE_TRANSITION');
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('lets exactly one of settle and reverse win', async () => {
    const buyer = await makeBuyer(50_000);
    const payment = (await pay(buyer, 10_000)).json().data;
    const [s, r] = await Promise.all([settle(payment.id), reverse(payment.id)]);
    expect([s!.statusCode, r!.statusCode].sort()).toEqual([200, 422]);
    const final = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: payment.id } });
    expect(final.status).toBe(s!.statusCode === 200 ? 'SETTLED' : 'REVERSED');
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('refuses to reverse a purchase that was already repaid', async () => {
    const buyer = await makeBuyer(50_000);
    const payment = (await pay(buyer, 10_000)).json().data;
    await repay(buyer, 10_000);
    expect((await reverse(payment.id)).json().error.code).toBe('INVALID_STATE_TRANSITION');
    expect((await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('AUTHORIZED');
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('refuses to reverse a partly or fully repaid purchase while a later purchase keeps the balance high', async () => {
    const buyer = await makeBuyer(50_000);
    const older = (await pay(buyer, 10_000)).json().data;
    const newer = (await pay(buyer, 20_000)).json().data;
    await repay(buyer, 5_000); // oldest first: the older purchase is half repaid
    expect((await reverse(older.id)).json().error.code).toBe('INVALID_STATE_TRANSITION');
    await repay(buyer, 5_000); // now fully repaid, outstanding 20_000 still covers its amount
    expect((await reverse(older.id)).json().error.code).toBe('INVALID_STATE_TRANSITION');
    expect((await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: older.id } })).status).toBe('AUTHORIZED');
    // The newer purchase has nothing repaid, so it can be reversed.
    expect((await reverse(newer.id)).json().data.status).toBe('REVERSED');
    expect(await account(buyer)).toMatchObject({ outstandingPaise: 0, availablePaise: 50_000 });
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('applies one repayment when the same full repayment is submitted twice in parallel', async () => {
    const buyer = await makeBuyer(50_000);
    await pay(buyer, 10_000);
    const clientTxnId = `rep-${randomUUID()}`;
    const results = await Promise.all([repay(buyer, 10_000, { clientTxnId }), repay(buyer, 10_000, { clientTxnId })]);
    expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(results[0]!.json().data.repayment.id).toBe(results[1]!.json().data.repayment.id);
    expect(await prisma.postpaidRepayment.count({ where: { accountId: buyer.accountId } })).toBe(1);
    expect(await account(buyer)).toMatchObject({ outstandingPaise: 0, availablePaise: 50_000 });
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('keeps balances exact when the account is suspended while purchases are in flight', async () => {
    for (let round = 0; round < 3; round++) {
      const buyer = await makeBuyer(50_000);
      const [purchases] = await Promise.all([
        Promise.all(Array.from({ length: 3 }, () => pay(buyer, 5_000))),
        prisma.postpaidAccount.update({ where: { id: buyer.accountId }, data: { status: 'SUSPENDED' } }),
      ]);
      const authorized = purchases.filter((r) => r.json().data.status === 'AUTHORIZED').length;
      for (const r of purchases.filter((x) => x.json().data.status !== 'AUTHORIZED')) {
        expect(r.json().data).toMatchObject({ status: 'FAILED', failureReason: 'ACCOUNT_NOT_ACTIVE' });
      }
      expect((await account(buyer)).outstandingPaise).toBe(authorized * 5_000);
      await expectNoDrift(buyer);
    }
  }, TIMEOUT);

  it('fails purchases on a suspended account but still accepts repayments', async () => {
    const buyer = await makeBuyer(50_000);
    await pay(buyer, 10_000);
    await prisma.postpaidAccount.update({ where: { id: buyer.accountId }, data: { status: 'SUSPENDED' } });
    const res = await pay(buyer, 1_000);
    expect(res.json().data).toMatchObject({ status: 'FAILED', failureReason: 'ACCOUNT_NOT_ACTIVE' });
    expect((await repay(buyer, 10_000)).statusCode).toBe(200);
    expect(await account(buyer)).toMatchObject({ availablePaise: 50_000, outstandingPaise: 0 });
    await expectNoDrift(buyer);
  }, TIMEOUT);

  it('rejects unknown QR codes, customers without an account and wrong roles', async () => {
    const buyer = await makeBuyer();
    expect((await pay(buyer, 1_000, { qr: 'upi://pay?pa=nobody@demo' })).json().error.code).toBe('NOT_FOUND');
    const noAccount = await prisma.customer.create({ data: { phone: `+917${suffix()}`, name: 'No account' } });
    customerIds.push(noAccount.id);
    const stranger = { customerId: noAccount.id, accountId: '', token: tokenFor(randomUUID(), 'CUSTOMER', null, noAccount.id) };
    expect((await pay(stranger, 1_000)).json().error.code).toBe('NOT_FOUND');
    expect((await repay(stranger, 1_000)).json().error.code).toBe('NOT_FOUND');
    expect(await prisma.paymentAttempt.count({ where: { accountId: buyer.accountId } })).toBe(0);

    const payment = (await pay(buyer, 1_000)).json().data;
    expect((await settle(payment.id, buyer)).statusCode).toBe(403);
    expect((await settle(payment.id, shop)).statusCode).toBe(403);
    expect((await reverse(payment.id, shop)).statusCode).toBe(403);
    expect((await call('POST', '/v1/payments', shop, { merchantQr: shop.qr, amountPaise: 1_000, clientTxnId: 'pay-shop-1' })).statusCode).toBe(403);
    expect((await settle(randomUUID())).json().error.code).toBe('NOT_FOUND');
  }, TIMEOUT);

  it('resolves a scanned QR to the verified shop name before paying', async () => {
    const buyer = await makeBuyer();
    const res = await call('GET', `/v1/payments/payee?qr=${encodeURIComponent(shop.qr)}`, buyer);
    expect(res.json().data).toEqual({ merchantId: shop.id, shopName: expect.stringMatching(/^Pay shop/) });
    expect((await call('GET', `/v1/payments/payee?qr=${encodeURIComponent('upi://pay?pa=nobody@demo')}`, buyer)).json().error.code).toBe('NOT_FOUND');
    expect((await call('GET', '/v1/payments/payee?qr=', buyer)).json().error.code).toBe('VALIDATION_FAILED');
    expect((await call('GET', `/v1/payments/payee?qr=${encodeURIComponent(shop.qr)}`, shop)).statusCode).toBe(403);
  }, TIMEOUT);

  it('shows the customer their own Postpaid purchases and repayments, newest first', async () => {
    const buyer = await makeBuyer(50_000);
    const first = (await pay(buyer, 1_000)).json().data;
    const second = (await pay(buyer, 2_000)).json().data;
    const repaid = (await repay(buyer, 500)).json().data.repayment;
    const history = (await call('GET', '/v1/credit/account/history', buyer)).json().data;
    expect(history.payments.map((p: { id: string }) => p.id)).toEqual([second.id, first.id]);
    expect(history.repayments).toEqual([repaid]);
    expect((await call('GET', '/v1/credit/account/history', await makeBuyer())).json().data).toEqual({ payments: [], repayments: [] });
    expect((await call('GET', '/v1/credit/account/history', shop)).statusCode).toBe(403);
    const noAccount = await prisma.customer.create({ data: { phone: `+917${suffix()}`, name: 'No account' } });
    customerIds.push(noAccount.id);
    const stranger = { token: tokenFor(randomUUID(), 'CUSTOMER', null, noAccount.id) };
    expect((await call('GET', '/v1/credit/account/history', stranger)).json().error.code).toBe('NOT_FOUND');
  }, TIMEOUT);

  it('lists a shop\'s received payments newest first, with settlement, across pages', async () => {
    const pageShop = await makeShop();
    const buyer = await makeBuyer(50_000);
    const first = (await pay(buyer, 1_000, { qr: pageShop.qr })).json().data;
    const second = (await pay(buyer, 2_000, { qr: pageShop.qr })).json().data;
    await settle(first.id);
    const p1 = (await call('GET', '/v1/merchants/me/payments?limit=1', pageShop)).json().data;
    expect(p1.items.map((i: { payment: { id: string } }) => i.payment.id)).toEqual([second.id]);
    expect(p1.nextCursor).toBe(second.id);
    const p2 = (await call('GET', `/v1/merchants/me/payments?limit=1&cursor=${p1.nextCursor}`, pageShop)).json().data;
    expect(p2.items[0]).toMatchObject({ payment: { id: first.id, status: 'SETTLED' }, settlement: { status: 'SETTLED' } });
    expect(p2.nextCursor).toBeNull();
    expect((await call('GET', `/v1/merchants/me/payments?cursor=${randomUUID()}`, pageShop)).json().error.code).toBe('VALIDATION_FAILED');
    expect((await call('GET', '/v1/merchants/me/payments', otherShop)).json().data.items).toEqual([]);
  }, TIMEOUT);
});
