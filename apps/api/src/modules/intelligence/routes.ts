import type { FastifyPluginAsync } from 'fastify';
import { ShortlistBand } from '@udaan/shared';
import { authOf } from '../../lib/auth';
import { prisma } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';
import { getAssessmentSnapshot } from './service';

const bandOrder = [
  ShortlistBand.STRONG,
  ShortlistBand.GOOD,
  ShortlistBand.INSUFFICIENT_EVIDENCE,
  ShortlistBand.NOT_SHORTLISTED,
];

const routes: FastifyPluginAsync = async (app) => {
  route(app, contract('GET', '/v1/intelligence/shortlist'), async ({ req }) => {
    const merchantId = authOf(req).merchantId;
    if (!merchantId) throw new AppError('FORBIDDEN', 'Merchant profile not found');

    const [khatas, outstanding] = await Promise.all([
      prisma.merchantCustomer.findMany({
        where: { merchantId },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        include: {
          customer: { select: { name: true, phone: true } },
          entries: {
            where: { status: { not: 'DISCARDED' } },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { createdAt: true },
          },
        },
      }),
      prisma.merchantCustomer.aggregate({
        where: { merchantId },
        _sum: { outstandingPaise: true },
      }),
    ]);

    const scoredItems = await Promise.all(khatas.map(async (khata) => {
      const snapshot = await getAssessmentSnapshot(khata.id);
      return {
        khata: {
          id: khata.id,
          merchantId: khata.merchantId,
          customerId: khata.customerId,
          displayName: khata.displayName,
          customerName: khata.customer.name,
          customerPhone: khata.customer.phone,
          outstandingPaise: khata.outstandingPaise,
          lastEntryAt: khata.entries[0]?.createdAt.toISOString() ?? null,
        },
        assessment: snapshot.assessment,
        features: snapshot.features,
      };
    }));
    const repaidTabs = scoredItems.reduce((sum, item) => sum + item.features.repaidTabs, 0);
    const onTimeTabs = scoredItems.reduce((sum, item) => sum + item.features.onTimeTabs, 0);
    const lateCustomerCount = scoredItems.filter((item) => item.features.oldestOpenTabDays !== null).length;

    scoredItems.sort((a, b) =>
      bandOrder.indexOf(a.assessment.band) - bandOrder.indexOf(b.assessment.band) ||
      b.assessment.score - a.assessment.score ||
      a.khata.displayName.localeCompare(b.khata.displayName),
    );

    return {
      insights: {
        stuckPaise: outstanding._sum.outstandingPaise ?? 0,
        lateCustomerCount,
        onTimeSharePct: repaidTabs ? Math.round((onTimeTabs / repaidTabs) * 100) : 0,
      },
      items: scoredItems.map(({ khata, assessment }) => ({ khata, assessment })),
    };
  });

  // Owner: @Aspirant200715 · Issue #14. The customer's own reasons, shown on the credit invitation.
  route(app, contract('GET', '/v1/intelligence/my-invitation'), async ({ req }) => {
    const customerId = authOf(req).customerId;
    if (!customerId) throw new AppError('FORBIDDEN', 'Customer profile not found');
    const khatas = await prisma.merchantCustomer.findMany({
      where: { customerId },
      orderBy: { id: 'asc' },
      select: { id: true, merchant: { select: { shopName: true } } },
    });
    const items = [];
    for (const khata of khatas) {
      const { assessment } = await getAssessmentSnapshot(khata.id);
      items.push({ merchantCustomerId: khata.id, shopName: khata.merchant.shopName, assessment });
    }
    return items.sort((a, b) =>
      bandOrder.indexOf(a.assessment.band) - bandOrder.indexOf(b.assessment.band) || b.assessment.score - a.assessment.score);
  });
};

export default routes;
