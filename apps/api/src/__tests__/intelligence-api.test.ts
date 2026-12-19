import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_PROFILES, seedDemoData } from '../../prisma/seed-data';
import { buildApp } from '../app';
import { getConfig } from '../lib/config';
import { prisma } from '../lib/db';
import { signToken } from '../lib/jwt';
import { getAssessmentSnapshot } from '../modules/intelligence/service';
import { hasDatabase } from './test-db';

const TIMEOUT = 60_000;

describe.skipIf(!hasDatabase)('repayment intelligence API', () => {
  let app: FastifyInstance;
  let merchantId: string;
  let merchantUserId: string;
  let otherMerchantId: string;
  let otherMerchantUserId: string;
  let otherMerchantKhataId: string;
  let merchantToken: string;
  let otherMerchantToken: string;

  const tokenFor = (userId: string, id: string) =>
    signToken({ userId, role: 'MERCHANT', merchantId: id, customerId: null }, getConfig().JWT_SECRET, 3600).token;

  beforeAll(async () => {
    const seeded = await seedDemoData(prisma);
    merchantId = seeded.merchantId;
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { id: merchantId } });
    merchantUserId = merchant.userId;
    merchantToken = tokenFor(merchantUserId, merchantId);

    const suffix = randomUUID().replaceAll('-', '').slice(0, 9);
    const otherUser = await prisma.user.create({
      data: { phone: `+919${suffix}`, role: 'MERCHANT', name: 'Second intelligence test shop' },
    });
    const otherMerchant = await prisma.merchant.create({
      data: { userId: otherUser.id, shopName: 'Second shop', city: 'Test', qrCode: `upi://test/intelligence/${suffix}` },
    });
    otherMerchantId = otherMerchant.id;
    otherMerchantUserId = otherUser.id;
    otherMerchantToken = tokenFor(otherUser.id, otherMerchant.id);

    const customer = await prisma.customer.findUniqueOrThrow({
      where: { phone: DEMO_PROFILES.find((profile) => profile.key === 'sunita')!.phone },
    });
    const otherKhata = await prisma.merchantCustomer.create({
      data: { merchantId: otherMerchant.id, customerId: customer.id, displayName: 'Sunita at second shop' },
    });
    otherMerchantKhataId = otherKhata.id;
    app = buildApp();
    await app.ready();
  }, TIMEOUT);

  afterAll(async () => {
    await app?.close();
    if (otherMerchantKhataId) {
      await prisma.creditAssessment.deleteMany({ where: { merchantCustomerId: otherMerchantKhataId } });
      await prisma.merchantCustomer.deleteMany({ where: { id: otherMerchantKhataId } });
    }
    if (otherMerchantId) {
      await prisma.merchant.deleteMany({ where: { id: otherMerchantId } });
      await prisma.user.deleteMany({ where: { id: otherMerchantUserId } });
    }
    if (merchantId) {
      const seededKhatas = await prisma.merchantCustomer.findMany({
        where: { merchantId, customer: { phone: { in: DEMO_PROFILES.map((profile) => profile.phone) } } },
        select: { id: true },
      });
      await prisma.creditAssessment.deleteMany({
        where: { merchantCustomerId: { in: seededKhatas.map((khata) => khata.id) } },
      });
    }
  });

  it('returns explainable rule assessments for seeded demo customers and marks thin files insufficient', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/intelligence/shortlist',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data;
    expect(data.items).toHaveLength(DEMO_PROFILES.length);
    expect(data.items.every((item: { assessment: { reasons: unknown[]; modelVersion: string } }) =>
      item.assessment.reasons.length >= 2 && item.assessment.modelVersion === 'repayment-rules-v1',
    )).toBe(true);
    const savita = data.items.find((item: { khata: { customerPhone: string } }) =>
      item.khata.customerPhone === DEMO_PROFILES.find((profile) => profile.key === 'savita')!.phone,
    );
    expect(savita.assessment.band).toBe('INSUFFICIENT_EVIDENCE');
    const sunita = data.items.find((item: { khata: { customerPhone: string } }) =>
      item.khata.customerPhone === DEMO_PROFILES.find((profile) => profile.key === 'sunita')!.phone,
    );
    expect(sunita.assessment.reasons).toMatchSnapshot();
    expect(data.insights.stuckPaise).toBeGreaterThan(0);
    expect(data.insights.lateCustomerCount).toBeGreaterThan(0);
    expect(data.insights.onTimeSharePct).toBeGreaterThanOrEqual(0);
    expect(data.insights.onTimeSharePct).toBeLessThanOrEqual(100);
    expect(response.body.toLowerCase()).not.toContain('approved');

    const repeated = await app.inject({
      method: 'GET',
      url: '/v1/intelligence/shortlist',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    const savedBefore = await prisma.creditAssessment.count({ where: { merchantCustomerId: sunita.khata.id } });
    expect(repeated.json().data.items.find(
      (item: { khata: { id: string } }) => item.khata.id === sunita.khata.id,
    ).assessment.id).toBe(sunita.assessment.id);
    expect(await prisma.creditAssessment.count({ where: { merchantCustomerId: sunita.khata.id } })).toBe(savedBefore);
  }, TIMEOUT);

  it('excludes seeded reversed, disputed and draft rows from repayment evidence', async () => {
    const findKhata = async (key: string) => {
      const profile = DEMO_PROFILES.find((item) => item.key === key)!;
      return prisma.merchantCustomer.findFirstOrThrow({
        where: { merchantId, customer: { phone: profile.phone } },
        select: { id: true },
      });
    };
    const [ramesh, suresh, anitha, savita] = await Promise.all([
      findKhata('ramesh'), findKhata('suresh'), findKhata('anitha'), findKhata('savita'),
    ]);
    const [rameshFeatures, sureshFeatures, anithaFeatures, savitaFeatures] = await Promise.all([
      getAssessmentSnapshot(ramesh.id),
      getAssessmentSnapshot(suresh.id),
      getAssessmentSnapshot(anitha.id),
      getAssessmentSnapshot(savita.id),
    ]);
    const rameshEligibleDebts = await prisma.ledgerEntry.count({
      where: {
        merchantCustomerId: ramesh.id,
        type: 'UDHAAR',
        status: 'CONFIRMED',
        customerAck: 'ACKNOWLEDGED',
        reversedBy: null,
        reversesEntryId: null,
      },
    });
    expect(rameshFeatures.features.eligibleUdhaarCount).toBe(rameshEligibleDebts);
    expect(sureshFeatures.features.disputeCount).toBeGreaterThan(0);
    expect(anithaFeatures.features.disputeCount).toBeGreaterThan(0);
    expect(savitaFeatures.assessment.band).toBe('INSUFFICIENT_EVIDENCE');
    expect(await prisma.ledgerEntry.count({
      where: { merchantCustomerId: savita.id, status: 'PENDING_CONFIRMATION' },
    })).toBeGreaterThan(0);
    expect(savitaFeatures.features.eligibleUdhaarCount).toBe(await prisma.ledgerEntry.count({
      where: {
        merchantCustomerId: savita.id,
        type: 'UDHAAR',
        status: 'CONFIRMED',
        customerAck: 'ACKNOWLEDGED',
        reversedBy: null,
        reversesEntryId: null,
      },
    }));
  }, TIMEOUT);

  it('scopes a shared customer’s assessment to the merchant-customer khata', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/intelligence/shortlist',
      headers: { authorization: `Bearer ${otherMerchantToken}` },
    });
    expect(response.statusCode, response.body).toBe(200);
    const items = response.json().data.items;
    expect(items).toHaveLength(1);
    expect(items[0].khata.id).toBe(otherMerchantKhataId);
    expect(items[0].assessment.merchantCustomerId).toBe(otherMerchantKhataId);
    expect(items[0].assessment.band).toBe('INSUFFICIENT_EVIDENCE');
  });

  it('requires a merchant session', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/intelligence/shortlist' });
    expect(response.statusCode).toBe(401);
  });

  it('shows a customer only their own shortlist reasons, per shop, without approval language', async () => {
    const sunita = await prisma.customer.findUniqueOrThrow({
      where: { phone: DEMO_PROFILES.find((profile) => profile.key === 'sunita')!.phone },
    });
    const token = signToken({ userId: sunita.userId ?? randomUUID(), role: 'CUSTOMER', merchantId: null, customerId: sunita.id }, getConfig().JWT_SECRET, 3600).token;
    const res = await app.inject({ method: 'GET', url: '/v1/intelligence/my-invitation', headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);
    const items = res.json().data as Array<{ shopName: string; merchantCustomerId: string; band: string; reasons: Array<{ text: string }> }>;
    const khataIds = (await prisma.merchantCustomer.findMany({ where: { customerId: sunita.id }, select: { id: true } })).map((k) => k.id);
    expect(items.map((i) => i.merchantCustomerId).sort()).toEqual(khataIds.sort());
    const seededShop = items.find((i) => i.shopName === 'Shree Ganesh Kirana')!;
    expect(seededShop.band).toBe('STRONG');
    expect(seededShop.reasons.length).toBeGreaterThanOrEqual(2);
    // Read-only: opening the invitation writes no assessment rows.
    const before = await prisma.creditAssessment.count({ where: { merchantCustomerId: { in: khataIds } } });
    await app.inject({ method: 'GET', url: '/v1/intelligence/my-invitation', headers: { authorization: `Bearer ${token}` } });
    expect(await prisma.creditAssessment.count({ where: { merchantCustomerId: { in: khataIds } } })).toBe(before);
    expect(JSON.stringify(items).toLowerCase()).not.toContain('approved');
    const merchant = await app.inject({ method: 'GET', url: '/v1/intelligence/my-invitation', headers: { authorization: `Bearer ${merchantToken}` } });
    expect(merchant.statusCode).toBe(403);
  }, TIMEOUT);
});
