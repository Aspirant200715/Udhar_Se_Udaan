import type { ConsentRecord as ConsentRow, LenderAssessment as AssessmentRow } from '@prisma/client';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { ConsentScope, ConsentStatus, type ConsentRecord, type LenderAssessment } from '@udaan/shared';
import { audit } from '../../lib/audit';
import { authOf } from '../../lib/auth';
import { prisma, type Tx } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';
import { withTxRetry } from '../../lib/tx';
import type { AuthModuleOptions } from '../auth/routes';
import { createOfferForAssessment } from '../credit/service';
import { getCustomerRepaymentFeatures } from '../intelligence/service';
import { LENDER_RULES_VERSION, simulateLender } from './lender';

// Owner: @Aspirant200715 · Issue #11
// Consent grant/revoke and the consent-gated simulated lender assessment.

const PURPOSE = 'LENDER_DATA_SHARE';
/** What the simulated lender reads. UPI_HISTORY is accepted but not read until payments (#13) exist. */
const ASSESSMENT_SCOPES = [ConsentScope.KHATA_SUMMARY, ConsentScope.REPAYMENT_HISTORY];

const routes: FastifyPluginAsync<AuthModuleOptions> = async (app, opts) => {
  const otpStore = opts.otpStore;
  if (!otpStore) throw new Error('consent module needs the shared OtpStore');
  // withTxRetry may run a handler twice; an OTP is single-use, so verify it once per request.
  const otpVerified = new WeakSet<FastifyRequest>();

  route(app, contract('GET', '/v1/consent'), async ({ req }) => {
    const rows = await prisma.consentRecord.findMany({
      where: { customerId: customerIdOf(req) },
      orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(toConsent);
  });

  route(app, contract('POST', '/v1/consent', true), async ({ req, body }, tx) => {
    const customerId = customerIdOf(req);
    if (!otpVerified.has(req)) {
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { phone: true } });
      try {
        otpStore.verify(customer.phone, body.otp);
      } catch (error) {
        // Not UNAUTHENTICATED: the session is fine, and the app signs out on that code.
        if (error instanceof AppError && error.code === 'UNAUTHENTICATED') throw new AppError('VALIDATION_FAILED', error.message);
        throw error;
      }
      otpVerified.add(req);
    }

    // One active consent per purpose: serialize grants per customer and supersede the old one.
    await tx.$queryRaw`SELECT "id" FROM "Customer" WHERE "id" = ${customerId} FOR UPDATE`;
    const now = new Date();
    const active = await tx.consentRecord.findMany({
      where: { customerId, purpose: PURPOSE, status: ConsentStatus.GRANTED },
      select: { id: true },
    });
    for (const old of active) {
      await revoke(tx, old.id, now, req, 'SUPERSEDED');
    }
    const created = await tx.consentRecord.create({
      data: { customerId, purpose: PURPOSE, scope: body.scope, status: ConsentStatus.GRANTED, otpVerifiedAt: now, grantedAt: now },
    });
    await audit(tx, 'CONSENT_GRANTED', { type: 'ConsentRecord', id: created.id }, { purpose: PURPOSE, scope: body.scope }, req);
    return toConsent(created);
  });

  route(app, contract('POST', '/v1/consent/:id/revoke'), async ({ req, params }) =>
    withTxRetry(async (tx) => {
      const consent = await lockConsent(tx, params!.id, customerIdOf(req));
      if (consent.status === ConsentStatus.REVOKED) return toConsent(consent);
      return toConsent(await revoke(tx, consent.id, new Date(), req, 'CUSTOMER_REQUEST'));
    }),
  );

  route(app, contract('POST', '/v1/consent/assessments', true), async ({ req, body }, tx) => {
    const customerId = customerIdOf(req);
    // Same lock order as grant and offer acceptance (Customer → ConsentRecord/CreditOffer): an approval
    // can't create an offer while an accept is activating an account for this customer.
    await tx.$queryRaw`SELECT "id" FROM "Customer" WHERE "id" = ${customerId} FOR UPDATE`;
    // The consent lock makes the consent check and the data read atomic: a revoke waits until we
    // commit, and an assessment that starts after a revoke sees REVOKED.
    const consent = await lockConsent(tx, body.consentId, customerId);
    const scope = consent.scope as string[];
    const missing = ASSESSMENT_SCOPES.filter((s) => !scope.includes(s));
    if (consent.status !== ConsentStatus.GRANTED || consent.purpose !== PURPOSE) {
      throw new AppError('CONSENT_REQUIRED', 'Lender data sharing consent is not active. Grant consent again to continue.');
    }
    if (missing.length) {
      throw new AppError('CONSENT_REQUIRED', `This consent does not cover ${missing.join(', ')}. Grant consent with those scopes.`);
    }

    const khatas = await getCustomerRepaymentFeatures(tx, customerId, new Date());
    const result = simulateLender(khatas);
    const assessment = await tx.lenderAssessment.create({
      data: {
        customerId, consentId: consent.id, decision: result.decision, limitPaise: result.limitPaise,
        reasons: result.reasons, rulesVersion: LENDER_RULES_VERSION,
      },
    });
    await audit(tx, 'LENDER_DATA_READ', { type: 'ConsentRecord', id: consent.id }, {
      lenderAssessmentId: assessment.id,
      scopesRead: ASSESSMENT_SCOPES,
      khataCount: khatas.length,
      decision: result.decision,
    }, req);
    // Approval (lender) creates an offer; acceptance and activation are separate customer steps (#12).
    if (result.decision === 'APPROVED') await createOfferForAssessment(tx, assessment, req);
    return toAssessment(assessment);
  });
};

function customerIdOf(req: FastifyRequest): string {
  const { customerId } = authOf(req);
  if (!customerId) throw new AppError('FORBIDDEN', 'Customer profile not found');
  return customerId;
}

/** Locks the customer's own consent row. Someone else's consent is NOT_FOUND, so ids can't be probed. */
async function lockConsent(tx: Tx, id: string, customerId: string): Promise<ConsentRow> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "ConsentRecord" WHERE "id" = ${id} AND "customerId" = ${customerId} FOR UPDATE`;
  if (!locked.length) throw new AppError('NOT_FOUND', 'Consent not found');
  // Read after locking so a revoke that committed while we waited is visible.
  return tx.consentRecord.findUniqueOrThrow({ where: { id } });
}

/** GRANTED → REVOKED once; a consent already revoked keeps its original revokedAt and audit row. */
async function revoke(tx: Tx, id: string, at: Date, req: FastifyRequest, reason: string): Promise<ConsentRow> {
  const changed = await tx.consentRecord.updateMany({
    where: { id, status: ConsentStatus.GRANTED },
    data: { status: ConsentStatus.REVOKED, revokedAt: at, version: { increment: 1 } },
  });
  if (changed.count === 1) {
    await audit(tx, 'CONSENT_REVOKED', { type: 'ConsentRecord', id }, { purpose: PURPOSE, reason }, req);
  }
  return tx.consentRecord.findUniqueOrThrow({ where: { id } });
}

function toConsent(row: ConsentRow): ConsentRecord {
  return {
    id: row.id,
    customerId: row.customerId,
    purpose: row.purpose as typeof PURPOSE,
    status: row.status,
    scope: row.scope as ConsentRecord['scope'],
    grantedAt: row.grantedAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

function toAssessment(row: AssessmentRow): LenderAssessment {
  return {
    id: row.id,
    customerId: row.customerId,
    consentId: row.consentId,
    decision: row.decision,
    limitPaise: row.limitPaise,
    reasons: row.reasons as string[],
    rulesVersion: row.rulesVersion,
    simulated: true,
    createdAt: row.createdAt.toISOString(),
  };
}

export default routes;
