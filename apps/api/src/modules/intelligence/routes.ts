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

    const [khatas, outstanding, lateCustomerCount] = await Promise.all([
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
      prisma.merchantCustomer.count({
        where: {
          merchantId,
          outstandingPaise: { gt: 0 },
          entries: {
            some: {
              status: 'CONFIRMED',
              createdAt: { lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
            },
          },
        },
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
};

export default routes;
