import { Prisma } from '@prisma/client';
import type { CreditAssessment } from '@udaan/shared';
import { prisma } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { MODEL_VERSION, scoreEntries, type AssessmentEntry, type RepaymentFeatures } from './score';

export const assessmentInclude = {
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
      features: scored.features,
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
    features: scored.features,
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
