import { Prisma } from '@prisma/client';
import type { CreditAssessment } from '@udaan/shared';
import { prisma, type Tx } from '../../lib/db';
import { AppError } from '../../lib/errors';
import {
  MODEL_VERSION, computeRepaymentFeatures, scoreEntries, withBalanceGuard, type AssessmentEntry, type RepaymentFeatures,
} from './score';

export type { RepaymentFeatures };

const assessmentInclude = {
  reversedBy: { select: { id: true } },
  allocationsAsRepayment: { select: { udhaarEntryId: true, amountPaise: true } },
} satisfies Prisma.LedgerEntryInclude;

export async function getAssessmentSnapshot(merchantCustomerId: string): Promise<{
  assessment: CreditAssessment;
  features: RepaymentFeatures;
}> {
  const khata = await prisma.merchantCustomer.findUnique({
    where: { id: merchantCustomerId },
    include: { entries: { include: assessmentInclude } },
  });
  if (!khata) throw new AppError('NOT_FOUND', 'Khata not found');

  const scored = scoreEntries(khata.entries as AssessmentEntry[], new Date());
  const features = withBalanceGuard(scored.features, khata.outstandingPaise);
  const reasons = scored.reasons as Prisma.InputJsonValue;
  const latest = await prisma.creditAssessment.findFirst({
    where: { merchantCustomerId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  if (
    latest?.modelVersion === MODEL_VERSION &&
    latest.score === scored.score &&
    latest.band === scored.band &&
    JSON.stringify(latest.reasons) === JSON.stringify(scored.reasons)
  ) {
    return {
      features,
      assessment: {
      id: latest.id,
      merchantCustomerId,
      band: latest.band,
      score: latest.score,
      reasons: scored.reasons,
      modelVersion: latest.modelVersion,
      createdAt: latest.createdAt.toISOString(),
      },
    };
  }

  const saved = await prisma.creditAssessment.create({
    data: {
      merchantCustomerId,
      band: scored.band,
      score: scored.score,
      reasons,
      modelVersion: MODEL_VERSION,
    },
  });
  return {
    features,
    assessment: {
      id: saved.id,
      merchantCustomerId,
      band: saved.band,
      score: saved.score,
      reasons: scored.reasons,
      modelVersion: saved.modelVersion,
      createdAt: saved.createdAt.toISOString(),
    },
  };
}

export async function getLatestAssessment(merchantCustomerId: string): Promise<CreditAssessment> {
  return (await getAssessmentSnapshot(merchantCustomerId)).assessment;
}

/**
 * Repayment features for every khata of one customer (all shops), read inside the caller's transaction.
 * Used by the consent-gated lender assessment (#11) so the read commits with its consent check.
 */
export async function getCustomerRepaymentFeatures(tx: Tx, customerId: string, now: Date): Promise<RepaymentFeatures[]> {
  const khatas = await tx.merchantCustomer.findMany({
    where: { customerId },
    orderBy: { id: 'asc' },
    select: { outstandingPaise: true, entries: { include: assessmentInclude } },
  });
  return khatas.map((khata) =>
    withBalanceGuard(computeRepaymentFeatures(khata.entries as AssessmentEntry[], now), khata.outstandingPaise));
}

/**
 * The customer's own shortlist per shop, computed on read: no CreditAssessment rows are written.
 * Used by the customer invitation (#14).
 */
export async function previewCustomerAssessments(customerId: string, now = new Date()) {
  const khatas = await prisma.merchantCustomer.findMany({
    where: { customerId },
    orderBy: { id: 'asc' },
    select: { id: true, merchant: { select: { shopName: true } }, entries: { include: assessmentInclude } },
  });
  return khatas.map((khata) => {
    const scored = scoreEntries(khata.entries as AssessmentEntry[], now);
    return { merchantCustomerId: khata.id, shopName: khata.merchant.shopName, band: scored.band, score: scored.score, reasons: scored.reasons };
  });
}
