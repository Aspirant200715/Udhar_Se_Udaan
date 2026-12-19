import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { getConfig } from '../lib/config';
import { prisma } from '../lib/db';
import { signToken } from '../lib/jwt';
import { hasDatabase } from './test-db';

const TIMEOUT = 30_000;

describe.skipIf(!hasDatabase)('merchant khata and ledger API', () => {
  const run = randomUUID().replaceAll('-', '');
  const digits = run.replace(/\D/g, '').slice(0, 9).padEnd(9, '0');
  const phone = (offset: number) => `+919${String((BigInt(digits) + BigInt(offset)) % 1_000_000_000n).padStart(9, '0')}`;
  const values = {
    merchantA: phone(1),
    merchantB: phone(2),
    customerA: phone(3),
    customerB: phone(4),
    customerC: phone(5),
    admin: phone(6),
  };
  let app: FastifyInstance;
  let merchantA: { id: string; userId: string };
  let merchantB: { id: string; userId: string };
  let customerA: { id: string; userId: string };
  let customerB: { id: string; userId: string };
  let adminUserId: string;
  let tokenA: string;
  let tokenB: string;
  let customerTokenA: string;
  let customerTokenB: string;
  let adminToken: string;
  let khataA: string;
  let khataB: string;
  let khataExtra: string;

  const token = (userId: string, role: 'MERCHANT' | 'CUSTOMER' | 'ADMIN', merchantId: string | null, customerId: string | null) =>
    signToken({ userId, role, merchantId, customerId }, getConfig().JWT_SECRET, 3600).token;
  const post = (url: string, body: Record<string, unknown>, auth: string, idempotencyKey?: string) =>
    app.inject({
      method: 'POST',
      url,
      headers: {
        authorization: `Bearer ${auth}`,
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      payload: body,
    });
  const get = (url: string, auth: string) =>
    app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${auth}` } });

  beforeAll(async () => {
    const makeUser = (phoneNumber: string, role: 'MERCHANT' | 'CUSTOMER') =>
      prisma.user.create({ data: { phone: phoneNumber, role, name: `Test ${phoneNumber}` } });
    const [userA, userB, userCustomerA, userCustomerB, admin] = await Promise.all([
      makeUser(values.merchantA, 'MERCHANT'),
      makeUser(values.merchantB, 'MERCHANT'),
      makeUser(values.customerA, 'CUSTOMER'),
      makeUser(values.customerB, 'CUSTOMER'),
      prisma.user.create({ data: { phone: values.admin, role: 'ADMIN', name: 'Ledger test admin' } }),
    ]);
    adminUserId = admin.id;
    merchantA = await prisma.merchant.create({
      data: { userId: userA.id, shopName: `Shop A ${run}`, city: 'Test', qrCode: `upi://test/${run}/a` },
    });
    merchantB = await prisma.merchant.create({
      data: { userId: userB.id, shopName: `Shop B ${run}`, city: 'Test', qrCode: `upi://test/${run}/b` },
    });
    customerA = { ...await prisma.customer.create({ data: { phone: values.customerA, name: 'Customer A', userId: userCustomerA.id } }), userId: userCustomerA.id };
    customerB = { ...await prisma.customer.create({ data: { phone: values.customerB, name: 'Customer B', userId: userCustomerB.id } }), userId: userCustomerB.id };
    tokenA = token(userA.id, 'MERCHANT', merchantA.id, null);
    tokenB = token(userB.id, 'MERCHANT', merchantB.id, null);
    customerTokenA = token(userCustomerA.id, 'CUSTOMER', null, customerA.id);
    customerTokenB = token(userCustomerB.id, 'CUSTOMER', null, customerB.id);
    adminToken = token(admin.id, 'ADMIN', null, null);
    app = buildApp();
    await app.ready();

    const linkedA = await post('/v1/merchants/me/customers', {
      phone: values.customerA, name: 'Should not overwrite', displayName: 'A customer',
    }, tokenA, `khata-${run}-a`);
    expect(linkedA.statusCode, linkedA.body).toBe(200);
    khataA = linkedA.json().data.id;
    const linkedB = await post('/v1/merchants/me/customers', {
      phone: values.customerA, name: 'Also ignored', displayName: 'Same customer at B',
    }, tokenB, `khata-${run}-b`);
    expect(linkedB.statusCode, linkedB.body).toBe(200);
    khataB = linkedB.json().data.id;
    expect(linkedB.json().data.customerId).toBe(linkedA.json().data.customerId);
    expect(await prisma.customer.count({ where: { phone: values.customerA } })).toBe(1);
    expect((await prisma.customer.findUniqueOrThrow({ where: { phone: values.customerA } })).name).toBe('Customer A');
    const newCustomerBody = { phone: values.customerC, name: 'New Customer', displayName: 'New tab' };
    const created = await post('/v1/merchants/me/customers', newCustomerBody, tokenA, `new-customer-${run}`);
    const replay = await post('/v1/merchants/me/customers', newCustomerBody, tokenA, `new-customer-${run}`);
    expect(created.statusCode, created.body).toBe(200);
    expect(replay.json().data).toEqual(created.json().data);
    khataExtra = created.json().data.id;
    expect(await prisma.customer.count({ where: { phone: values.customerC } })).toBe(1);
  }, TIMEOUT);

  afterAll(async () => {
    await app?.close();
    const khataIds = [khataA, khataB, khataExtra].filter(Boolean);
    if (customerA?.id) {
      await prisma.postpaidRepayment.deleteMany({ where: { account: { customerId: customerA.id } } });
      await prisma.paymentAttempt.deleteMany({ where: { account: { customerId: customerA.id } } });
      await prisma.postpaidAccount.deleteMany({ where: { customerId: customerA.id } });
      await prisma.creditOffer.deleteMany({ where: { customerId: customerA.id } });
      await prisma.lenderAssessment.deleteMany({ where: { customerId: customerA.id } });
      await prisma.consentRecord.deleteMany({ where: { customerId: customerA.id } });
    }
    const entries = await prisma.ledgerEntry.findMany({
      where: { merchantCustomerId: { in: khataIds } },
      select: { id: true },
    });
    const entityIds = [...khataIds, ...entries.map((entry) => entry.id)];
    await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: [merchantA?.userId, merchantB?.userId].filter(Boolean) } } });
    await prisma.idempotencyRecord.deleteMany({
      where: { scope: { startsWith: merchantA?.userId ?? 'no-test-user' } },
    });
    await prisma.idempotencyRecord.deleteMany({
      where: { scope: { startsWith: merchantB?.userId ?? 'no-test-user' } },
    });
    await prisma.repaymentAllocation.deleteMany({
      where: { OR: [{ repaymentEntryId: { in: entries.map((entry) => entry.id) } }, { udhaarEntryId: { in: entries.map((entry) => entry.id) } }] },
    });
    await prisma.ledgerEntry.deleteMany({ where: { merchantCustomerId: { in: khataIds } } });
    await prisma.merchantCustomer.deleteMany({ where: { id: { in: khataIds } } });
    await prisma.merchant.deleteMany({ where: { id: { in: [merchantA?.id, merchantB?.id].filter(Boolean) } } });
    await prisma.customer.deleteMany({
      where: { OR: [{ id: { in: [customerA?.id, customerB?.id].filter(Boolean) } }, { phone: values.customerC }] },
    });
    await prisma.user.deleteMany({ where: { phone: { in: Object.values(values) } } });
  }, TIMEOUT);

  async function createEntry(options: {
    amountPaise?: number;
    type?: 'UDHAAR' | 'ADJUSTMENT';
    direction?: 'INCREASE' | 'DECREASE';
    merchantCustomerId?: string;
    clientTxnId?: string;
  } = {}) {
    const body = {
      merchantCustomerId: options.merchantCustomerId ?? khataA,
      clientTxnId: options.clientTxnId ?? `txn-${randomUUID().replaceAll('-', '')}`,
      type: options.type ?? 'UDHAAR',
      amountPaise: options.amountPaise ?? 10_000,
      ...(options.direction ? { direction: options.direction } : {}),
      source: 'MANUAL',
    };
    const response = await post('/v1/ledger/entries', body, tokenA, `idem-${randomUUID()}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as {
      id: string; status: string; amountPaise: number; direction: string | null; createdAt: string;
    };
  }

  it('provides own merchant profile and paged/searchable khata lists', async () => {
    const profile = await get('/v1/merchants/me', tokenA);
    expect(profile.statusCode, profile.body).toBe(200);
    expect(profile.json().data.merchant.id).toBe(merchantA.id);
    expect(profile.json().data.totals).toMatchObject({ customerCount: 2, outstandingPaise: 0, pendingDraftCount: 0 });

    const page = await get('/v1/merchants/me/customers?limit=1&search=A%20customer', tokenA);
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json().data.items.map((item: { id: string }) => item.id)).toEqual([khataA]);
    expect(page.json().data.nextCursor).toBeNull();
    expect((await get('/v1/merchants/me/customers', tokenB)).json().data.items.map((item: { id: string }) => item.id)).toEqual([khataB]);

    const firstPage = await get('/v1/merchants/me/customers?limit=1', tokenA);
    expect(firstPage.json().data.items).toHaveLength(1);
    expect(firstPage.json().data.items[0].id).toBe(khataA);
    expect(firstPage.json().data.nextCursor).toBeTruthy();
    const secondPage = await get(`/v1/merchants/me/customers?limit=1&cursor=${firstPage.json().data.nextCursor}`, tokenA);
    expect(secondPage.json().data.items).toHaveLength(1);
    expect(secondPage.json().data.items[0].id).toBe(khataExtra);
    expect(secondPage.json().data.nextCursor).toBeNull();
  });

  it('extracts voice into review-only suggestions scoped to the authenticated merchant', async () => {
    const before = await prisma.ledgerEntry.count({ where: { merchantCustomerId: khataA } });
    const audioBase64 = Buffer.from('A customer, ₹340 udhaar').toString('base64');
    const response = await post('/v1/voice/extract', {
      audioBase64,
      mimeType: 'audio/wav',
      languageHint: 'en-IN',
    }, tokenA);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data).toMatchObject({
      transcript: 'A customer, ₹340 udhaar',
      customerName: 'A customer',
      amountPaise: 34_000,
      type: 'UDHAAR',
      confidence: expect.any(Number),
    });
    expect(response.json().data.candidates[0]).toMatchObject({
      merchantCustomerId: khataA,
      displayName: 'A customer',
    });
    expect(await prisma.ledgerEntry.count({ where: { merchantCustomerId: khataA } })).toBe(before);

    const unknown = await post('/v1/voice/extract', {
      audioBase64: Buffer.from('Completely unknown person, ₹340 udhaar').toString('base64'),
      mimeType: 'audio/wav',
    }, tokenA);
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json().data.customerName).toBe('Completely unknown person');
    expect(unknown.json().data.candidates).toEqual([]);
  });

  it('creates drafts without changing balance and confirms a concurrent double-confirm exactly once', async () => {
    const entry = await createEntry();
    expect(entry.status).toBe('PENDING_CONFIRMATION');
    expect((await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataA } })).outstandingPaise).toBe(0);
    const [first, second] = await Promise.all([
      post(`/v1/ledger/entries/${entry.id}/confirm`, {}, tokenA),
      post(`/v1/ledger/entries/${entry.id}/confirm`, {}, tokenA),
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    expect(first.json().data.outstandingPaise).toBe(10_000);
    expect(second.json().data.outstandingPaise).toBe(10_000);
    expect(await prisma.auditLog.count({ where: { entityId: entry.id, action: 'LEDGER_ENTRY_CONFIRMED' } })).toBe(1);
  });

  it('deduplicates clientTxnId even when a client retries with a new idempotency key', async () => {
    const body = {
      merchantCustomerId: khataA,
      clientTxnId: `offline-${run}`,
      type: 'UDHAAR',
      amountPaise: 345,
      source: 'MANUAL',
    };
    const parallel = await Promise.all([0, 1, 2, 3].map((index) =>
      post('/v1/ledger/entries', body, tokenA, `offline-key-${run}-${index}`),
    ));
    expect(parallel.map((response) => response.statusCode)).toEqual([200, 200, 200, 200]);
    const createdId = parallel[0]!.json().data.id;
    expect(parallel.map((response) => response.json().data.id)).toEqual([createdId, createdId, createdId, createdId]);
    expect(await prisma.auditLog.count({
      where: { entityId: createdId, action: 'LEDGER_DRAFT_CREATED' },
    })).toBe(1);
    const conflict = await post('/v1/ledger/entries', { ...body, amountPaise: 346 }, tokenA, `offline-conflict-${run}`);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('CONFLICT');
    expect(await prisma.ledgerEntry.count({ where: { merchantCustomerId: khataA, clientTxnId: body.clientTxnId } })).toBe(1);
  });

  it('records a partial repayment oldest-first and replays an identical request exactly once', async () => {
    const oldest = await createEntry({ amountPaise: 1_000, merchantCustomerId: khataExtra });
    const newer = await createEntry({ amountPaise: 3_000, merchantCustomerId: khataExtra });
    await post(`/v1/ledger/entries/${oldest.id}/confirm`, {}, tokenA);
    await post(`/v1/ledger/entries/${newer.id}/confirm`, {}, tokenA);
    const body = {
      merchantCustomerId: khataExtra,
      clientTxnId: `partial-repayment-${run}`,
      amountPaise: 1_500,
      source: 'MANUAL',
    };
    const first = await post('/v1/ledger/repayments', body, tokenA, `repayment-key-${run}`);
    const replay = await post('/v1/ledger/repayments', body, tokenA, `repayment-key-${run}`);
    expect(first.statusCode, first.body).toBe(200);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().data).toEqual(first.json().data);
    expect(first.json().data.entry).toMatchObject({
      type: 'REPAYMENT', amountPaise: 1_500, status: 'CONFIRMED', direction: null,
    });
    expect(first.json().data.allocations).toEqual([
      { udhaarEntryId: oldest.id, amountPaise: 1_000 },
      { udhaarEntryId: newer.id, amountPaise: 500 },
    ]);
    expect(first.json().data.outstandingPaise).toBe(2_500);
    const reversal = await post(`/v1/ledger/entries/${first.json().data.entry.id}/reverse`, {
      clientTxnId: `reverse-partial-repayment-${run}`,
      reason: 'Repayment was recorded against the wrong cash receipt',
    }, tokenA, `reverse-partial-repayment-key-${run}`);
    expect(reversal.statusCode, reversal.body).toBe(200);
    expect(reversal.json().data.outstandingPaise).toBe(4_000);
    const afterReversal = await post('/v1/ledger/repayments', {
      ...body,
      clientTxnId: `reallocated-after-reversal-${run}`,
    }, tokenA, `reallocated-after-reversal-key-${run}`);
    expect(afterReversal.statusCode, afterReversal.body).toBe(200);
    expect(afterReversal.json().data.allocations).toEqual(first.json().data.allocations);
    expect(afterReversal.json().data.outstandingPaise).toBe(2_500);
    expect(await prisma.ledgerEntry.count({
      where: { merchantCustomerId: khataExtra, clientTxnId: body.clientTxnId, type: 'REPAYMENT' },
    })).toBe(1);
    const remainder = await post('/v1/ledger/repayments', {
      merchantCustomerId: khataExtra,
      clientTxnId: `partial-remainder-${run}`,
      amountPaise: 2_500,
      source: 'MANUAL',
    }, tokenA, `partial-remainder-key-${run}`);
    expect(remainder.statusCode, remainder.body).toBe(200);
    expect(remainder.json().data.outstandingPaise).toBe(0);
  });

  it('allows repayment of disputed confirmed debt and rejects zero, float, and overpayment inputs safely', async () => {
    const debt = await createEntry({ amountPaise: 1_000, merchantCustomerId: khataExtra });
    await post(`/v1/ledger/entries/${debt.id}/confirm`, {}, tokenA);
    await prisma.ledgerEntry.update({ where: { id: debt.id }, data: { customerAck: 'DISPUTED' } });

    const paid = await post('/v1/ledger/repayments', {
      merchantCustomerId: khataExtra,
      clientTxnId: `disputed-repayment-${run}`,
      amountPaise: 100,
      source: 'MANUAL',
    }, tokenA, `disputed-repayment-key-${run}`);
    expect(paid.statusCode, paid.body).toBe(200);
    expect(paid.json().data.allocations).toEqual([{ udhaarEntryId: debt.id, amountPaise: 100 }]);

    for (const [suffix, amount] of [['zero', 0], ['float', 1.5], ['over', 901]] as const) {
      const response = await post('/v1/ledger/repayments', {
        merchantCustomerId: khataExtra,
        clientTxnId: `invalid-${suffix}-${run}`,
        amountPaise: amount,
        source: 'MANUAL',
      }, tokenA, `invalid-${suffix}-key-${run}`);
      expect(response.statusCode, response.body).toBe(suffix === 'over' ? 422 : 400);
      if (suffix === 'over') expect(response.json().error.code).toBe('OVERPAYMENT');
    }
    expect((await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataExtra } })).outstandingPaise).toBe(900);
    const clearBalance = await post('/v1/ledger/repayments', {
      merchantCustomerId: khataExtra,
      clientTxnId: `disputed-remainder-${run}`,
      amountPaise: 900,
      source: 'MANUAL',
    }, tokenA, `disputed-remainder-key-${run}`);
    expect(clearBalance.statusCode, clearBalance.body).toBe(200);
    expect(clearBalance.json().data.outstandingPaise).toBe(0);
  });

  it('allocates repayment against a confirmed increase adjustment without counting its reversal counter', async () => {
    const adjustment = await createEntry({
      type: 'ADJUSTMENT',
      direction: 'INCREASE',
      amountPaise: 10_000,
      merchantCustomerId: khataExtra,
    });
    await post(`/v1/ledger/entries/${adjustment.id}/confirm`, {}, tokenA);

    const repayment = await post('/v1/ledger/repayments', {
      merchantCustomerId: khataExtra,
      clientTxnId: `adjustment-repayment-${run}`,
      amountPaise: 10_000,
      source: 'MANUAL',
    }, tokenA, `adjustment-repayment-key-${run}`);
    expect(repayment.statusCode, repayment.body).toBe(200);
    expect(repayment.json().data.allocations).toEqual([{ udhaarEntryId: adjustment.id, amountPaise: 10_000 }]);
    expect(repayment.json().data.outstandingPaise).toBe(0);

    const reverse = await post(`/v1/ledger/entries/${adjustment.id}/reverse`, {
      clientTxnId: `reverse-adjustment-${run}`,
      reason: 'Adjustment was recorded in error',
    }, tokenA, `reverse-adjustment-key-${run}`);
    expect(reverse.statusCode).toBe(422);
    expect(reverse.json().error.code).toBe('OVERPAYMENT');
    expect((await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataExtra } })).outstandingPaise).toBe(0);
  });

  it('allows only one of two concurrent repayments that together exceed outstanding', async () => {
    const debt = await createEntry({ amountPaise: 1_000, merchantCustomerId: khataExtra });
    await post(`/v1/ledger/entries/${debt.id}/confirm`, {}, tokenA);
    const attempt = (clientTxnId: string) => post('/v1/ledger/repayments', {
      merchantCustomerId: khataExtra, clientTxnId, amountPaise: 700, source: 'MANUAL',
    }, tokenA, `idem-${clientTxnId}`);
    const [first, second] = await Promise.all([
      attempt(`compete-a-${run}`),
      attempt(`compete-b-${run}`),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 422]);
    const winner = first.statusCode === 200 ? first : second;
    const loser = first.statusCode === 422 ? first : second;
    expect(winner.json().data.outstandingPaise).toBe(300);
    expect(loser.json().error.code).toBe('OVERPAYMENT');
    expect(await prisma.ledgerEntry.count({
      where: {
        merchantCustomerId: khataExtra,
        type: 'REPAYMENT',
        clientTxnId: { in: [`compete-a-${run}`, `compete-b-${run}`] },
      },
    })).toBe(1);
    expect(await prisma.repaymentAllocation.aggregate({
      where: {
        repayment: {
          merchantCustomerId: khataExtra,
          clientTxnId: { in: [`compete-a-${run}`, `compete-b-${run}`] },
        },
      },
      _sum: { amountPaise: true },
    })).toMatchObject({ _sum: { amountPaise: 700 } });
    const clearBalance = await post('/v1/ledger/repayments', {
      merchantCustomerId: khataExtra,
      clientTxnId: `competing-remainder-${run}`,
      amountPaise: 300,
      source: 'MANUAL',
    }, tokenA, `competing-remainder-key-${run}`);
    expect(clearBalance.statusCode, clearBalance.body).toBe(200);
    expect(clearBalance.json().data.outstandingPaise).toBe(0);
  });

  it('reports no balance drift and restricts the consistency endpoint to admins', async () => {
    expect((await get('/v1/ledger/consistency', tokenA)).statusCode).toBe(403);
    const now = new Date();
    const consent = await prisma.consentRecord.create({
      data: {
        customerId: customerA.id,
        purpose: 'LENDER_DATA_SHARE',
        scope: ['khata_summary'],
        status: 'GRANTED',
        otpVerifiedAt: now,
      },
    });
    const assessment = await prisma.lenderAssessment.create({
      data: {
        customerId: customerA.id,
        consentId: consent.id,
        decision: 'APPROVED',
        rulesVersion: 'simulated-lender-v1',
        limitPaise: 100_000,
        reasons: { test: 'consistency-repaid-account' },
      },
    });
    const offer = await prisma.creditOffer.create({
      data: {
        customerId: customerA.id,
        lenderAssessmentId: assessment.id,
        status: 'ACCEPTED',
        limitPaise: 100_000,
        kfs: { test: true },
        kfsVersion: 'test',
        expiresAt: new Date(now.getTime() + 60_000),
        acceptedAt: now,
      },
    });
    const account = await prisma.postpaidAccount.create({
      data: {
        customerId: customerA.id,
        offerId: offer.id,
        limitPaise: 100_000,
        availablePaise: 100_000,
        outstandingPaise: 0,
      },
    });
    const payment = await prisma.paymentAttempt.create({
      data: {
        accountId: account.id,
        merchantId: merchantA.id,
        clientTxnId: `settled-purchase-${run}`,
        amountPaise: 30_000,
        status: 'SETTLED',
      },
    });
    const accountRepayment = await prisma.postpaidRepayment.create({
      data: { accountId: account.id, clientTxnId: `postpaid-repayment-${run}`, amountPaise: 30_000 },
    });
    expect(payment.amountPaise).toBe(accountRepayment.amountPaise);

    await prisma.merchantCustomer.update({
      where: { id: khataA },
      data: { outstandingPaise: { increment: 1 } },
    });
    const drifted = await get('/v1/ledger/consistency', adminToken);
    expect(drifted.statusCode, drifted.body).toBe(200);
    expect(drifted.json().data.drift).toContainEqual({
      entityType: 'MerchantCustomer',
      entityId: khataA,
      field: 'outstandingPaise',
      cachedPaise: expect.any(Number),
      computedPaise: expect.any(Number),
    });
    await prisma.merchantCustomer.update({
      where: { id: khataA },
      data: { outstandingPaise: { decrement: 1 } },
    });
    const response = await get('/v1/ledger/consistency', adminToken);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data.checkedKhatas).toBeGreaterThanOrEqual(3);
    expect(response.json().data.checkedAccounts).toBeGreaterThanOrEqual(1);
    expect(response.json().data.drift).toEqual([]);

    await prisma.postpaidRepayment.delete({ where: { id: accountRepayment.id } });
    await prisma.paymentAttempt.delete({ where: { id: payment.id } });
    await prisma.postpaidAccount.delete({ where: { id: account.id } });
    await prisma.creditOffer.delete({ where: { id: offer.id } });
    await prisma.lenderAssessment.delete({ where: { id: assessment.id } });
    await prisma.consentRecord.delete({ where: { id: consent.id } });
  });

  it('serializes confirm-versus-reverse races and rejects confirming a reversed entry', async () => {
    const entry = await createEntry({ amountPaise: 14_000 });
    const [confirm, reverse] = await Promise.all([
      post(`/v1/ledger/entries/${entry.id}/confirm`, {}, tokenA),
      post(`/v1/ledger/entries/${entry.id}/reverse`, { clientTxnId: `race-${run}`, reason: 'Race reversal test' }, tokenA, `reverse-${run}`),
    ]);
    expect([200, 422]).toContain(confirm.statusCode);
    expect([200, 422]).toContain(reverse.statusCode);
    expect(confirm.statusCode === 200 || reverse.statusCode === 200).toBe(true);
    const saved = await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: entry.id } });
    const khata = await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataA } });
    if (saved.status === 'REVERSED') {
      expect(reverse.statusCode).toBe(200);
      expect(khata.outstandingPaise).toBe(10_000); // the earlier confirmed entry only
      expect((await post(`/v1/ledger/entries/${entry.id}/confirm`, {}, tokenA)).json().error.code).toBe('INVALID_STATE_TRANSITION');
    } else {
      expect(saved.status).toBe('CONFIRMED');
      expect(khata.outstandingPaise).toBe(24_000);
      expect(reverse.json().error.code).toBe('INVALID_STATE_TRANSITION');
    }
  });

  it('reverses a confirmed entry with a linked decreasing adjustment and exact balance restoration', async () => {
    const balanceBefore = (await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataA } })).outstandingPaise;
    const entry = await createEntry({ amountPaise: 12_345 });
    await post(`/v1/ledger/entries/${entry.id}/confirm`, {}, tokenA);
    const response = await post(
      `/v1/ledger/entries/${entry.id}/reverse`,
      { clientTxnId: `reverse-${run}`, reason: 'Entered on wrong customer tab' },
      tokenA,
      `reverse-key-${run}`,
    );
    expect(response.statusCode, response.body).toBe(200);
    const { reversed, counterEntry, outstandingPaise } = response.json().data;
    expect(reversed.status).toBe('REVERSED');
    expect(counterEntry).toMatchObject({
      merchantCustomerId: khataA,
      type: 'ADJUSTMENT',
      amountPaise: 12_345,
      direction: 'DECREASE',
      status: 'CONFIRMED',
      reversesEntryId: entry.id,
    });
    expect(outstandingPaise).toBe(balanceBefore);
    expect((await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataA } })).outstandingPaise).toBe(balanceBefore);
    expect(await prisma.auditLog.count({ where: { entityId: entry.id, action: 'LEDGER_ENTRY_REVERSED' } })).toBe(1);
    expect((await post(`/v1/ledger/entries/${entry.id}/reverse`, {
      clientTxnId: `reverse-again-${run}`, reason: 'Duplicate reversal attempt',
    }, tokenA, `reverse-second-${run}`)).statusCode).toBe(422);
  });

  it('returns CONFLICT and rolls back a reversal if its clientTxnId was already used', async () => {
    const original = await createEntry({ amountPaise: 2_000 });
    await post(`/v1/ledger/entries/${original.id}/confirm`, {}, tokenA);
    const balanceBefore = (await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataA } })).outstandingPaise;
    const usedTxnId = `existing-entry-${run}`;
    await createEntry({ amountPaise: 100, clientTxnId: usedTxnId });

    const response = await post(`/v1/ledger/entries/${original.id}/reverse`, {
      clientTxnId: usedTxnId, reason: 'Try to reuse an existing transaction ID',
    }, tokenA, `duplicate-counter-key-${run}`);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('CONFLICT');
    expect(response.json().error.message).toMatch(/clientTxnId is already used/);
    expect(await prisma.ledgerEntry.findUniqueOrThrow({
      where: { id: original.id }, select: { status: true, reversedBy: { select: { id: true } } },
    })).toEqual({ status: 'CONFIRMED', reversedBy: null });
    expect((await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataA } })).outstandingPaise).toBe(balanceBefore);
    expect(await prisma.auditLog.count({ where: { entityId: original.id, action: 'LEDGER_ENTRY_REVERSED' } })).toBe(0);
  });

  it('rejects reversal while a udhaar is partly repaid, then reverses repayment and udhaar in order', async () => {
    const udhaar = await createEntry({ amountPaise: 8_000, merchantCustomerId: khataExtra });
    await post(`/v1/ledger/entries/${udhaar.id}/confirm`, {}, tokenA);
    const originalBalance = 8_000;
    const repayment = await prisma.$transaction(async (tx) => {
      const row = await tx.ledgerEntry.create({
        data: {
          merchantCustomerId: khataExtra,
          clientTxnId: `repay-to-reverse-${run}`,
          type: 'REPAYMENT',
          amountPaise: 2_000,
          status: 'CONFIRMED',
          customerAck: 'PENDING',
          source: 'MANUAL',
          createdByUserId: merchantA.userId,
          confirmedAt: new Date(),
        },
      });
      await tx.repaymentAllocation.create({ data: { repaymentEntryId: row.id, udhaarEntryId: udhaar.id, amountPaise: 2_000 } });
      await tx.merchantCustomer.update({ where: { id: khataExtra }, data: { outstandingPaise: { decrement: 2_000 } } });
      return row;
    });

    const blocked = await post(`/v1/ledger/entries/${udhaar.id}/reverse`, {
      clientTxnId: `reverse-udhaar-first-${run}`, reason: 'Reverse before its repayment',
    }, tokenA, `reverse-udhaar-first-key-${run}`);
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.message).toMatch(/Reverse repayments against this udhaar first/);
    expect((await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: udhaar.id } })).status).toBe('CONFIRMED');
    expect((await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataExtra } })).outstandingPaise).toBe(6_000);

    const response = await post(`/v1/ledger/entries/${repayment.id}/reverse`, {
      clientTxnId: `reverse-repayment-${run}`, reason: 'Repayment was entered in error',
    }, tokenA, `reverse-repayment-key-${run}`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data.counterEntry).toMatchObject({
      type: 'ADJUSTMENT', amountPaise: 2_000, direction: 'INCREASE', reversesEntryId: repayment.id,
    });
    expect(response.json().data.outstandingPaise).toBe(originalBalance);
    expect(await prisma.repaymentAllocation.count({ where: { repaymentEntryId: repayment.id } })).toBe(1);
    expect((await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: repayment.id } })).status).toBe('REVERSED');

    const udhaarReversal = await post(`/v1/ledger/entries/${udhaar.id}/reverse`, {
      clientTxnId: `reverse-udhaar-${run}`, reason: 'Now the repayment is reversed',
    }, tokenA, `reverse-udhaar-key-${run}`);
    expect(udhaarReversal.statusCode, udhaarReversal.body).toBe(200);
    expect(udhaarReversal.json().data.outstandingPaise).toBe(0);
  });

  it('rejects an adjustment that would make the cached balance negative', async () => {
    const balance = (await prisma.merchantCustomer.findUniqueOrThrow({ where: { id: khataA } })).outstandingPaise;
    const adjustment = await createEntry({ type: 'ADJUSTMENT', direction: 'DECREASE', amountPaise: balance + 1 });
    const response = await post(`/v1/ledger/entries/${adjustment.id}/confirm`, {}, tokenA);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('OVERPAYMENT');
    expect((await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: adjustment.id } })).status).toBe('PENDING_CONFIRMATION');
  });

  it('keeps disputes visible to the customer, queues a merchant notification, and isolates khata reads', async () => {
    const entry = await createEntry({ clientTxnId: `dispute-${run}` });
    await post(`/v1/ledger/entries/${entry.id}/confirm`, {}, tokenA);
    const ack = await post(`/v1/ledger/entries/${entry.id}/ack`, {
      ack: 'DISPUTED', reason: 'This amount does not match my receipt',
    }, customerTokenA);
    expect(ack.statusCode, ack.body).toBe(200);
    expect(ack.json().data).toMatchObject({ id: entry.id, status: 'CONFIRMED', customerAck: 'DISPUTED' });

    const notification = await prisma.notification.findFirst({
      where: { userId: merchantA.userId, template: 'LEDGER_ENTRY_DISPUTED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(notification?.payload).toMatchObject({ entryId: entry.id, ack: 'DISPUTED' });
    const detail = await get(`/v1/ledger/khata/${khataA}`, customerTokenA);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().data.entries.find((item: { id: string }) => item.id === entry.id).customerAck).toBe('DISPUTED');
    expect(detail.json().data.entries.find((item: { id: string }) => item.id === entry.id).allocations).toEqual([]);
    const firstHistoryPage = await get(`/v1/ledger/khata/${khataA}?limit=1`, customerTokenA);
    const historyCursor = firstHistoryPage.json().data.nextCursor;
    expect(historyCursor).toBeTruthy();
    const nextHistoryPage = await get(`/v1/ledger/khata/${khataA}?limit=1&cursor=${historyCursor}`, customerTokenA);
    expect(nextHistoryPage.statusCode, nextHistoryPage.body).toBe(200);
    expect(nextHistoryPage.json().data.khata.lastEntryAt).toBe(firstHistoryPage.json().data.khata.lastEntryAt);
    expect((await get(`/v1/ledger/khata/${khataA}`, customerTokenB)).statusCode).toBe(403);

    const myKhatas = await get('/v1/ledger/my-khatas', customerTokenA);
    expect(myKhatas.statusCode).toBe(200);
    expect(myKhatas.json().data.map((item: { merchantCustomerId: string }) => item.merchantCustomerId).sort()).toEqual([khataA, khataB].sort());
    expect(myKhatas.json().data.find((item: { merchantCustomerId: string }) => item.merchantCustomerId === khataA).pendingAckCount).toBeGreaterThan(0);
  });

  it('hides unconfirmed drafts from customers without advancing their visible cursor or lastEntryAt', async () => {
    const before = await get(`/v1/ledger/khata/${khataA}`, customerTokenA);
    expect(before.statusCode).toBe(200);
    const draft = await createEntry({ clientTxnId: `customer-hidden-draft-${run}` });

    const customerView = await get(`/v1/ledger/khata/${khataA}`, customerTokenA);
    expect(customerView.statusCode, customerView.body).toBe(200);
    expect(customerView.json().data.entries.some((entry: { id: string }) => entry.id === draft.id)).toBe(false);
    expect(customerView.json().data.khata.lastEntryAt).toBe(before.json().data.khata.lastEntryAt);
    const hiddenCursor = await get(`/v1/ledger/khata/${khataA}?cursor=${draft.id}`, customerTokenA);
    expect(hiddenCursor.statusCode).toBe(400);

    const merchantView = await get(`/v1/ledger/khata/${khataA}`, tokenA);
    expect(merchantView.statusCode).toBe(200);
    expect(merchantView.json().data.entries.some((entry: { id: string; status: string }) =>
      entry.id === draft.id && entry.status === 'PENDING_CONFIRMATION')).toBe(true);
    expect(merchantView.json().data.khata.lastEntryAt).toBe(draft.createdAt);
  });

  it('discards only own pending drafts, hides discarded rows, and treats repeat discard as a no-op', async () => {
    const dashboardBefore = await get('/v1/merchants/me', tokenA);
    const customerBefore = await get('/v1/ledger/my-khatas', customerTokenA);
    const customerKhataBefore = customerBefore.json().data.find(
      (item: { merchantCustomerId: string }) => item.merchantCustomerId === khataA,
    );
    const draft = await createEntry({ clientTxnId: `discard-me-${run}` });
    const dashboardDuring = await get('/v1/merchants/me', tokenA);
    expect(dashboardDuring.json().data.totals.pendingDraftCount)
      .toBe(dashboardBefore.json().data.totals.pendingDraftCount + 1);

    const customerDuring = await get('/v1/ledger/my-khatas', customerTokenA);
    expect(customerDuring.json().data.find(
      (item: { merchantCustomerId: string }) => item.merchantCustomerId === khataA,
    ).lastEntryAt).toBe(customerKhataBefore.lastEntryAt);
    const merchantHistoryBefore = await get(`/v1/ledger/khata/${khataA}`, tokenA);
    expect(merchantHistoryBefore.json().data.entries.some((entry: { id: string }) => entry.id === draft.id)).toBe(true);

    const discarded = await post(`/v1/ledger/entries/${draft.id}/discard`, {}, tokenA);
    expect(discarded.statusCode, discarded.body).toBe(200);
    expect(discarded.json().data).toMatchObject({ id: draft.id, status: 'DISCARDED' });
    const merchantHistoryAfter = await get(`/v1/ledger/khata/${khataA}`, tokenA);
    expect(merchantHistoryAfter.json().data.entries.some((entry: { id: string }) => entry.id === draft.id)).toBe(false);
    const customerHistoryAfter = await get(`/v1/ledger/khata/${khataA}`, customerTokenA);
    expect(customerHistoryAfter.json().data.entries.some((entry: { id: string }) => entry.id === draft.id)).toBe(false);
    const dashboardAfter = await get('/v1/merchants/me', tokenA);
    expect(dashboardAfter.json().data.totals.pendingDraftCount)
      .toBe(dashboardBefore.json().data.totals.pendingDraftCount);
    expect((await get('/v1/ledger/my-khatas', customerTokenA)).json().data.find(
      (item: { merchantCustomerId: string }) => item.merchantCustomerId === khataA,
    ).lastEntryAt).toBe(customerKhataBefore.lastEntryAt);
    expect(await prisma.auditLog.count({ where: { entityId: draft.id, action: 'LEDGER_DRAFT_DISCARDED' } })).toBe(1);

    const repeat = await post(`/v1/ledger/entries/${draft.id}/discard`, {}, tokenA);
    expect(repeat.statusCode, repeat.body).toBe(200);
    expect(repeat.json().data.status).toBe('DISCARDED');
    expect(await prisma.auditLog.count({ where: { entityId: draft.id, action: 'LEDGER_DRAFT_DISCARDED' } })).toBe(1);

    const confirmed = await createEntry({ clientTxnId: `confirmed-not-discardable-${run}` });
    await post(`/v1/ledger/entries/${confirmed.id}/confirm`, {}, tokenA);
    const forbidden = await post(`/v1/ledger/entries/${confirmed.id}/discard`, {}, tokenA);
    expect(forbidden.statusCode).toBe(422);
    expect(forbidden.json().error.code).toBe('INVALID_STATE_TRANSITION');

    const otherMerchantDraft = await post('/v1/ledger/entries', {
      merchantCustomerId: khataB,
      clientTxnId: `other-merchant-draft-${run}`,
      type: 'UDHAAR',
      amountPaise: 100,
      source: 'MANUAL',
    }, tokenB, `other-merchant-draft-key-${run}`);
    expect(otherMerchantDraft.statusCode).toBe(200);
    const otherOwner = await post(`/v1/ledger/entries/${otherMerchantDraft.json().data.id}/discard`, {}, tokenA);
    expect(otherOwner.statusCode).toBe(403);
    expect((await prisma.ledgerEntry.findUniqueOrThrow({
      where: { id: otherMerchantDraft.json().data.id },
    })).status).toBe('PENDING_CONFIRMATION');
  });

  it('shows khata access boundaries and rejects a merchant posting to another merchant’s khata', async () => {
    const forbidden = await post('/v1/ledger/entries', {
      merchantCustomerId: khataB,
      clientTxnId: `forbidden-${run}`,
      type: 'UDHAAR',
      amountPaise: 100,
      source: 'MANUAL',
    }, tokenA, `forbidden-key-${run}`);
    expect(forbidden.statusCode).toBe(403);
    expect((await get(`/v1/ledger/khata/${khataB}`, tokenA)).statusCode).toBe(403);
    const ownedByBResponse = await post('/v1/ledger/entries', {
      merchantCustomerId: khataB,
      clientTxnId: `owned-by-b-${run}`,
      type: 'UDHAAR',
      amountPaise: 100,
      source: 'MANUAL',
    }, tokenB, `owned-by-b-key-${run}`);
    expect(ownedByBResponse.statusCode).toBe(200);
    const ownedByB = ownedByBResponse.json().data as { id: string };
    expect((await post(`/v1/ledger/entries/${ownedByB.id}/confirm`, {}, tokenA)).statusCode).toBe(403);
    expect((await post(`/v1/ledger/entries/${ownedByB.id}/reverse`, {
      clientTxnId: `foreign-reversal-${run}`, reason: 'Must not be allowed',
    }, tokenA, `foreign-key-${run}`)).statusCode).toBe(403);
  });
});
