import type { FastifyPluginAsync } from 'fastify';
import type { MerchantCustomer as MerchantCustomerModel } from '@prisma/client';
import { audit } from '../../lib/audit';
import { authOf } from '../../lib/auth';
import { prisma, type Tx } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';

type CustomerKhata = MerchantCustomerModel & {
  customer: { name: string; phone: string };
  entries?: { createdAt: Date }[];
};

function toCustomerKhata(row: CustomerKhata) {
  return {
    id: row.id,
    merchantId: row.merchantId,
    customerId: row.customerId,
    displayName: row.displayName,
    customerName: row.customer.name,
    customerPhone: row.customer.phone,
    outstandingPaise: row.outstandingPaise,
    lastEntryAt: row.entries?.[0]?.createdAt.toISOString() ?? null,
  };
}

async function merchantIdFor(tx: Tx, userId: string) {
  const merchant = await tx.merchant.findUnique({ where: { userId }, select: { id: true } });
  if (!merchant) throw new AppError('FORBIDDEN', 'Merchant profile not found');
  return merchant.id;
}

const routes: FastifyPluginAsync = async (app) => {
  route(app, contract('GET', '/v1/merchants/me'), async ({ req }) => {
    const auth = authOf(req);
    const merchant = await prisma.merchant.findUnique({
      where: { userId: auth.userId },
    });
    if (!merchant) throw new AppError('FORBIDDEN', 'Merchant profile not found');

    const [customerCount, total, pendingDraftCount, overdue] = await Promise.all([
      prisma.merchantCustomer.count({ where: { merchantId: merchant.id } }),
      prisma.merchantCustomer.aggregate({ where: { merchantId: merchant.id }, _sum: { outstandingPaise: true } }),
      prisma.ledgerEntry.count({
        where: { merchantCustomer: { merchantId: merchant.id }, status: 'PENDING_CONFIRMATION' },
      }),
      prisma.merchantCustomer.count({
        where: {
          merchantId: merchant.id,
          outstandingPaise: { gt: 0 },
          entries: { some: { status: 'CONFIRMED', createdAt: { lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } } },
        },
      }),
    ]);

    return {
      merchant: {
        id: merchant.id,
        userId: merchant.userId,
        shopName: merchant.shopName,
        city: merchant.city,
        qrCode: merchant.qrCode,
      },
      totals: {
        customerCount,
        outstandingPaise: total._sum.outstandingPaise ?? 0,
        lateCustomerCount: overdue,
        pendingDraftCount,
      },
    };
  });

  route(app, contract('GET', '/v1/merchants/me/customers'), async ({ req, query }) => {
    const merchantId = authOf(req).merchantId;
    if (!merchantId) throw new AppError('FORBIDDEN', 'Merchant profile not found');
    const options = query!;
    const where = {
      merchantId,
      ...(options.search
        ? {
            OR: [
              { displayName: { contains: options.search, mode: 'insensitive' as const } },
              { customer: { name: { contains: options.search, mode: 'insensitive' as const } } },
              { customer: { phone: { contains: options.search } } },
            ],
          }
        : {}),
    };
    if (options.cursor) {
      const cursor = await prisma.merchantCustomer.findFirst({ where: { id: options.cursor, ...where }, select: { id: true } });
      if (!cursor) throw new AppError('VALIDATION_FAILED', 'Customer cursor is not in this list');
    }
    const rows = await prisma.merchantCustomer.findMany({
      where,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      take: options.limit + 1,
      include: {
        customer: { select: { name: true, phone: true } },
        entries: {
          where: { status: { not: 'DISCARDED' } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
    const hasMore = rows.length > options.limit;
    const items = rows.slice(0, options.limit).map(toCustomerKhata);
    return { items, nextCursor: hasMore ? items.at(-1)!.id : null };
  });

  route(app, contract('POST', '/v1/merchants/me/customers', true), async ({ req, body }, tx) => {
    const auth = authOf(req);
    const merchantId = await merchantIdFor(tx, auth.userId);
    if (auth.merchantId !== merchantId) throw new AppError('FORBIDDEN', 'Merchant profile does not match this session');
    const customer = await tx.customer.upsert({
      where: { phone: body.phone },
      create: { phone: body.phone, name: body.name },
      update: {},
    });
    const khata = await tx.merchantCustomer.upsert({
      where: { merchantId_customerId: { merchantId, customerId: customer.id } },
      create: { merchantId, customerId: customer.id, displayName: body.displayName },
      update: { displayName: body.displayName },
      include: { customer: { select: { name: true, phone: true } } },
    });
    await audit(tx, 'KHATA_CREATED_OR_LINKED', { type: 'MerchantCustomer', id: khata.id }, { customerId: customer.id }, req);
    return toCustomerKhata(khata);
  }, {
    authorize: async ({ req }) => {
      const merchantId = authOf(req).merchantId;
      if (!merchantId || !(await prisma.merchant.findUnique({ where: { id: merchantId }, select: { id: true } }))) {
        throw new AppError('FORBIDDEN', 'Merchant profile not found');
      }
    },
  });
};

export default routes;
