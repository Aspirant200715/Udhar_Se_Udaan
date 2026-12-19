import { Prisma } from '@prisma/client';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { OfferStatus } from '@udaan/shared';
import { audit } from '../../lib/audit';
import { authOf } from '../../lib/auth';
import { prisma } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';
import { accountView, startOfferExpiry, toOffer } from './service';

// Owner: @Aspirant200715 · Issue #12
// Credit offers, KFS, atomic Postpaid activation.
const routes: FastifyPluginAsync = async (app) => {
  let stopExpiry: (() => Promise<void>) | undefined;
  app.addHook('onReady', async () => {
    stopExpiry = startOfferExpiry(() => app.log.error('credit offer expiry failed'));
  });
  app.addHook('onClose', async () => {
    await stopExpiry?.();
  });

  route(app, contract('GET', '/v1/credit/offers'), async ({ req }) => {
    const rows = await prisma.creditOffer.findMany({
      where: { customerId: customerIdOf(req) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    // Database clock, like acceptance and the expiry job, so the list never disagrees with them.
    const [{ now }] = await prisma.$queryRaw<[{ now: Date }]>`SELECT now() AS "now"`;
    return rows.map((row) => toOffer(row, now));
  });

  route(app, contract('POST', '/v1/credit/offers/:id/accept', true), async ({ req, params, body }, tx) => {
    const customerId = customerIdOf(req);
    // Serializes every accept by this customer, so two offers can't both activate.
    await tx.$queryRaw`SELECT "id" FROM "Customer" WHERE "id" = ${customerId} FOR UPDATE`;
    const offer = await tx.creditOffer.findFirst({ where: { id: params!.id, customerId } });
    if (!offer) throw new AppError('NOT_FOUND', 'Offer not found');
    if (offer.status === OfferStatus.EXPIRED) throw new AppError('OFFER_EXPIRED', 'This offer has expired. Run a new assessment for a fresh offer.');
    if (offer.status !== OfferStatus.OFFERED) {
      throw new AppError('INVALID_STATE_TRANSITION', `This offer is already ${offer.status.toLowerCase()}`);
    }
    if (body.kfsVersion !== offer.kfsVersion) {
      throw new AppError('CONFLICT', 'The Key Fact Statement you saw is not the current one. Review it again before accepting.');
    }
    const existing = await tx.postpaidAccount.findUnique({ where: { customerId }, select: { id: true } });
    if (existing) throw new AppError('CONFLICT', 'You already have a Postpaid account');

    // Expiry is checked against the database clock at this statement (clock_timestamp, not the
    // transaction-start now(), which would let an offer through after waiting on the Customer lock).
    const accepted = await tx.$executeRaw`
      UPDATE "CreditOffer" SET "status" = 'ACCEPTED', "acceptedAt" = clock_timestamp(), "version" = "version" + 1
      WHERE "id" = ${offer.id} AND "status" = 'OFFERED' AND "expiresAt" > clock_timestamp()`;
    if (accepted !== 1) throw new AppError('OFFER_EXPIRED', 'This offer expired before it could be accepted.');

    let account;
    try {
      account = await tx.postpaidAccount.create({
        data: { customerId, offerId: offer.id, limitPaise: offer.limitPaise, availablePaise: offer.limitPaise },
      });
    } catch (error) {
      // Backstop: unique customerId / offerId.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('CONFLICT', 'You already have a Postpaid account');
      }
      throw error;
    }
    const acceptedOffer = await tx.creditOffer.findUniqueOrThrow({ where: { id: offer.id } });
    await audit(tx, 'CREDIT_OFFER_ACCEPTED', { type: 'CreditOffer', id: offer.id }, {
      kfsVersion: acceptedOffer.kfsVersion, limitPaise: acceptedOffer.limitPaise,
    }, req);
    await audit(tx, 'POSTPAID_ACTIVATED', { type: 'PostpaidAccount', id: account.id }, {
      offerId: offer.id, limitPaise: account.limitPaise,
    }, req);
    return { offer: toOffer(acceptedOffer), account: await accountView(tx, account.id) };
  });

  route(app, contract('GET', '/v1/credit/account'), async ({ req }) => {
    const account = await prisma.postpaidAccount.findUnique({ where: { customerId: customerIdOf(req) }, select: { id: true } });
    if (!account) throw new AppError('NOT_FOUND', 'No Postpaid account yet');
    return accountView(prisma, account.id);
  });
};

function customerIdOf(req: FastifyRequest): string {
  const { customerId } = authOf(req);
  if (!customerId) throw new AppError('FORBIDDEN', 'Customer profile not found');
  return customerId;
}

export default routes;
