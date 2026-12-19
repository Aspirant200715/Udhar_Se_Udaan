-- CreateEnum
CREATE TYPE "LedgerEntryDirection" AS ENUM ('INCREASE', 'DECREASE');

-- AlterTable
ALTER TABLE "LedgerEntry" ADD COLUMN     "direction" "LedgerEntryDirection";

-- ADJUSTMENT rows must say whether they increase or decrease the balance; UDHAAR/REPAYMENT have a fixed direction.
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_direction_matches_type" CHECK (
    ("type" = 'ADJUSTMENT' AND "direction" IS NOT NULL)
    OR ("type" <> 'ADJUSTMENT' AND "direction" IS NULL)
);

-- Credit limits: offered/active limits are positive, an assessment can record zero for DECLINED/REFER.
ALTER TABLE "CreditOffer" ADD CONSTRAINT "CreditOffer_limitPaise_positive" CHECK ("limitPaise" > 0);
ALTER TABLE "PostpaidAccount" ADD CONSTRAINT "PostpaidAccount_limitPaise_positive" CHECK ("limitPaise" > 0);
ALTER TABLE "LenderAssessment" ADD CONSTRAINT "LenderAssessment_limitPaise_non_negative" CHECK ("limitPaise" >= 0);
