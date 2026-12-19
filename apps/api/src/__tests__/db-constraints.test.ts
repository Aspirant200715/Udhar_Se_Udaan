import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestPrisma, hasDatabase } from './test-db';

const TIMEOUT = 30_000;

describe.skipIf(!hasDatabase)('database money safety constraints', () => {
  const runId = randomUUID().replace(/[^0-9]/g, '').slice(0, 6).padEnd(6, '0');
  const phone = (n: number) => `+9198${runId}${String(n).padStart(2, '0')}`;

  let prisma: PrismaClient;
  let merchantUserId = '';
  let merchantId = '';
  let customerId = '';
  let creditCustomerId = '';
  let merchantCustomerId = '';
  let udhaarEntryId = '';
  let repaymentEntryId = '';
  let consentId = '';
  let assessmentId = '';
  let offerId = '';
  let accountId = '';
  let paymentAttemptId = '';

  async function expectCheckViolation(action: Promise<unknown>, constraint: string) {
    let caught: unknown;
    try {
      await action;
    } catch (error) {
      caught = error;
    }
    expect(caught, `expected CHECK violation for ${constraint}`).toBeDefined();
    const message = caught instanceof Error ? caught.message : String(caught);
    expect(message).toContain(constraint);
  }

  beforeAll(async () => {
    prisma = createTestPrisma();

    const merchantUser = await prisma.user.create({
      data: { phone: phone(1), role: 'MERCHANT', name: 'Constraint Test Merchant' },
    });
    merchantUserId = merchantUser.id;
    const merchant = await prisma.merchant.create({
      data: {
        userId: merchantUser.id,
        shopName: 'Constraint Test Shop',
        city: 'Testville',
        qrCode: `upi://test/${runId}`,
      },
    });
    merchantId = merchant.id;

    const customer = await prisma.customer.create({
      data: { phone: phone(2), name: 'Constraint Test Customer' },
    });
    customerId = customer.id;
    const khata = await prisma.merchantCustomer.create({
      data: { merchantId: merchant.id, customerId: customer.id, displayName: 'Test Khata' },
    });
    merchantCustomerId = khata.id;

    const confirmedAt = new Date();
    const udhaar = await prisma.ledgerEntry.create({
      data: {
        merchantCustomerId: khata.id,
        clientTxnId: `constraint-u-${runId}`,
        type: 'UDHAAR',
        amountPaise: 10_000,
        status: 'CONFIRMED',
        customerAck: 'ACKNOWLEDGED',
        source: 'MANUAL',
        createdByUserId: merchantUser.id,
        confirmedAt,
      },
    });
    udhaarEntryId = udhaar.id;
    const repayment = await prisma.ledgerEntry.create({
      data: {
        merchantCustomerId: khata.id,
        clientTxnId: `constraint-r-${runId}`,
        type: 'REPAYMENT',
        amountPaise: 5_000,
        status: 'CONFIRMED',
        customerAck: 'ACKNOWLEDGED',
        source: 'MANUAL',
        createdByUserId: merchantUser.id,
        confirmedAt,
      },
    });
    repaymentEntryId = repayment.id;

    const creditCustomer = await prisma.customer.create({
      data: { phone: phone(3), name: 'Constraint Test Borrower' },
    });
    creditCustomerId = creditCustomer.id;
    const consent = await prisma.consentRecord.create({
      data: {
        customerId: creditCustomer.id,
        purpose: 'LENDER_DATA_SHARE',
        scope: ['khata_summary'],
        status: 'GRANTED',
        otpVerifiedAt: confirmedAt,
      },
    });
    consentId = consent.id;
    const assessment = await prisma.lenderAssessment.create({
      data: {
        customerId: creditCustomer.id,
        consentId: consent.id,
        decision: 'APPROVED',
        rulesVersion: 'simulated-lender-v1',
        limitPaise: 100_000,
        reasons: { source: 'constraint-test' },
      },
    });
    assessmentId = assessment.id;
    const offer = await prisma.creditOffer.create({
      data: {
        customerId: creditCustomer.id,
        lenderAssessmentId: assessment.id,
        status: 'ACCEPTED',
        limitPaise: 100_000,
        kfs: { version: 'constraint-test' },
        kfsVersion: 'constraint-test',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        acceptedAt: confirmedAt,
      },
    });
    offerId = offer.id;
    const account = await prisma.postpaidAccount.create({
      data: {
        customerId: creditCustomer.id,
        offerId: offer.id,
        limitPaise: 100_000,
        availablePaise: 80_000,
        outstandingPaise: 20_000,
      },
    });
    accountId = account.id;
    const payment = await prisma.paymentAttempt.create({
      data: {
        accountId: account.id,
        merchantId: merchant.id,
        clientTxnId: `constraint-p-${runId}`,
        amountPaise: 5_000,
        status: 'AUTHORIZED',
      },
    });
    paymentAttemptId = payment.id;
  }, TIMEOUT);

  afterAll(async () => {
    if (!prisma) return;
    try {
      if (repaymentEntryId || udhaarEntryId) {
        await prisma.repaymentAllocation.deleteMany({
          where: {
            OR: [
              ...(repaymentEntryId ? [{ repaymentEntryId }] : []),
              ...(udhaarEntryId ? [{ udhaarEntryId }] : []),
            ],
          },
        });
      }
      if (paymentAttemptId) {
        await prisma.merchantSettlement.deleteMany({ where: { paymentAttemptId } });
        await prisma.paymentAttempt.deleteMany({ where: { id: paymentAttemptId } });
      }
      if (accountId) {
        await prisma.postpaidRepayment.deleteMany({ where: { accountId } });
        await prisma.postpaidAccount.deleteMany({ where: { id: accountId } });
      }
      if (offerId) await prisma.creditOffer.deleteMany({ where: { id: offerId } });
      if (assessmentId) await prisma.lenderAssessment.deleteMany({ where: { id: assessmentId } });
      if (consentId) await prisma.consentRecord.deleteMany({ where: { id: consentId } });
      if (merchantCustomerId) {
        await prisma.ledgerEntry.deleteMany({ where: { merchantCustomerId } });
        await prisma.merchantCustomer.deleteMany({ where: { id: merchantCustomerId } });
      }
      if (merchantId) await prisma.merchant.deleteMany({ where: { id: merchantId } });
      if (customerId || creditCustomerId) {
        await prisma.customer.deleteMany({ where: { id: { in: [customerId, creditCustomerId].filter(Boolean) } } });
      }
      if (merchantUserId) await prisma.user.deleteMany({ where: { id: merchantUserId } });
    } finally {
      await prisma.$disconnect();
    }
  }, TIMEOUT);

  it('accepts valid positive amounts and in-bounds balances', async () => {
    const updated = await prisma.postpaidAccount.update({
      where: { id: accountId },
      data: { availablePaise: 90_000, outstandingPaise: 10_000 },
    });
    expect(updated.availablePaise).toBe(90_000);
    expect(updated.outstandingPaise).toBe(10_000);
    await prisma.postpaidAccount.update({
      where: { id: accountId },
      data: { availablePaise: 80_000, outstandingPaise: 20_000 },
    });
  });

  it('rejects zero or negative LedgerEntry.amountPaise', async () => {
    for (const type of ['UDHAAR', 'ADJUSTMENT'] as const) {
      for (const amountPaise of [-1, 0]) {
        await expectCheckViolation(
          prisma.ledgerEntry.create({
            data: {
              merchantCustomerId,
              clientTxnId: `constraint-bad-ledger-${type}-${amountPaise}-${runId}`,
              type,
              amountPaise,
              direction: type === 'ADJUSTMENT' ? 'DECREASE' : null,
              source: 'MANUAL',
              createdByUserId: merchantUserId,
            },
          }),
          'LedgerEntry_amountPaise_positive',
        );
      }
    }
  });

  it('requires direction on ADJUSTMENT and forbids it on UDHAAR/REPAYMENT', async () => {
    await expectCheckViolation(
      prisma.ledgerEntry.create({
        data: {
          merchantCustomerId,
          clientTxnId: `constraint-adj-no-direction-${runId}`,
          type: 'ADJUSTMENT',
          amountPaise: 1_000,
          source: 'MANUAL',
          createdByUserId: merchantUserId,
        },
      }),
      'LedgerEntry_direction_matches_type',
    );
    await expectCheckViolation(
      prisma.ledgerEntry.create({
        data: {
          merchantCustomerId,
          clientTxnId: `constraint-udhaar-direction-${runId}`,
          type: 'UDHAAR',
          amountPaise: 1_000,
          direction: 'INCREASE',
          source: 'MANUAL',
          createdByUserId: merchantUserId,
        },
      }),
      'LedgerEntry_direction_matches_type',
    );
    await expectCheckViolation(
      prisma.ledgerEntry.create({
        data: {
          merchantCustomerId,
          clientTxnId: `constraint-repayment-direction-${runId}`,
          type: 'REPAYMENT',
          amountPaise: 1_000,
          direction: 'DECREASE',
          source: 'MANUAL',
          createdByUserId: merchantUserId,
        },
      }),
      'LedgerEntry_direction_matches_type',
    );
  });

  it('accepts ADJUSTMENT entries with a positive amount and explicit direction', async () => {
    for (const [direction, suffix] of [
      ['DECREASE', 'dec'],
      ['INCREASE', 'inc'],
    ] as const) {
      const adjustment = await prisma.ledgerEntry.create({
        data: {
          merchantCustomerId,
          clientTxnId: `constraint-adj-valid-${suffix}-${runId}`,
          type: 'ADJUSTMENT',
          amountPaise: 1_000,
          direction,
          status: 'CONFIRMED',
          customerAck: 'ACKNOWLEDGED',
          source: 'MANUAL',
          createdByUserId: merchantUserId,
          confirmedAt: new Date(),
        },
      });
      expect(adjustment.direction).toBe(direction);
    }
  });

  it('rejects non-positive RepaymentAllocation.amountPaise', async () => {
    await expectCheckViolation(
      prisma.repaymentAllocation.create({
        data: { repaymentEntryId, udhaarEntryId, amountPaise: -500 },
      }),
      'RepaymentAllocation_amountPaise_positive',
    );
  });

  it('rejects non-positive PaymentAttempt.amountPaise', async () => {
    await expectCheckViolation(
      prisma.paymentAttempt.create({
        data: {
          accountId,
          merchantId,
          clientTxnId: `constraint-bad-payment-${runId}`,
          amountPaise: 0,
        },
      }),
      'PaymentAttempt_amountPaise_positive',
    );
  });

  it('rejects non-positive MerchantSettlement.amountPaise', async () => {
    await expectCheckViolation(
      prisma.merchantSettlement.create({
        data: { paymentAttemptId, merchantId, amountPaise: -100 },
      }),
      'MerchantSettlement_amountPaise_positive',
    );
  });

  it('rejects non-positive PostpaidRepayment.amountPaise', async () => {
    await expectCheckViolation(
      prisma.postpaidRepayment.create({
        data: { accountId, clientTxnId: `constraint-bad-repayment-${runId}`, amountPaise: -1 },
      }),
      'PostpaidRepayment_amountPaise_positive',
    );
  });

  it('rejects negative MerchantCustomer.outstandingPaise', async () => {
    await expectCheckViolation(
      prisma.merchantCustomer.update({
        where: { id: merchantCustomerId },
        data: { outstandingPaise: -1 },
      }),
      'MerchantCustomer_outstandingPaise_non_negative',
    );
  });

  it('rejects negative PostpaidAccount.outstandingPaise', async () => {
    await expectCheckViolation(
      prisma.postpaidAccount.update({
        where: { id: accountId },
        data: { outstandingPaise: -1 },
      }),
      'PostpaidAccount_outstandingPaise_non_negative',
    );
  });

  it('rejects PostpaidAccount.availablePaise outside [0, limitPaise]', async () => {
    await expectCheckViolation(
      prisma.postpaidAccount.update({
        where: { id: accountId },
        data: { availablePaise: -1 },
      }),
      'PostpaidAccount_availablePaise_bounds',
    );
    await expectCheckViolation(
      prisma.postpaidAccount.update({
        where: { id: accountId },
        data: { availablePaise: 100_001 },
      }),
      'PostpaidAccount_availablePaise_bounds',
    );
  });

  it('rejects non-positive CreditOffer.limitPaise', async () => {
    for (const limitPaise of [-1, 0]) {
      await expectCheckViolation(
        prisma.creditOffer.update({
          where: { id: offerId },
          data: { limitPaise },
        }),
        'CreditOffer_limitPaise_positive',
      );
    }
  });

  it('rejects non-positive PostpaidAccount.limitPaise', async () => {
    // availablePaise 0 keeps the [0, limitPaise] bound satisfied so only the limit CHECK fires.
    await expectCheckViolation(
      prisma.postpaidAccount.update({
        where: { id: accountId },
        data: { limitPaise: 0, availablePaise: 0 },
      }),
      'PostpaidAccount_limitPaise_positive',
    );
  });

  it('rejects negative LenderAssessment.limitPaise but allows zero for a declined/referred assessment', async () => {
    await expectCheckViolation(
      prisma.lenderAssessment.update({
        where: { id: assessmentId },
        data: { limitPaise: -1 },
      }),
      'LenderAssessment_limitPaise_non_negative',
    );
    const zeroLimit = await prisma.lenderAssessment.update({
      where: { id: assessmentId },
      data: { limitPaise: 0 },
    });
    expect(zeroLimit.limitPaise).toBe(0);
  });
});
