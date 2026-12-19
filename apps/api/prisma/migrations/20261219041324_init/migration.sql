-- CreateEnum
CREATE TYPE "Role" AS ENUM ('MERCHANT', 'CUSTOMER', 'ADMIN');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('UDHAAR', 'REPAYMENT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "LedgerEntryStatus" AS ENUM ('PENDING_CONFIRMATION', 'CONFIRMED', 'REVERSED');

-- CreateEnum
CREATE TYPE "CustomerAck" AS ENUM ('PENDING', 'ACKNOWLEDGED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "EntrySource" AS ENUM ('VOICE', 'MANUAL');

-- CreateEnum
CREATE TYPE "ShortlistBand" AS ENUM ('STRONG', 'GOOD', 'INSUFFICIENT_EVIDENCE', 'NOT_SHORTLISTED');

-- CreateEnum
CREATE TYPE "ConsentStatus" AS ENUM ('GRANTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "LenderDecision" AS ENUM ('APPROVED', 'DECLINED', 'REFER');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'AUTHORIZED', 'FAILED', 'EXPIRED', 'REVERSED', 'SETTLED');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'SETTLED', 'FAILED');

-- CreateEnum
CREATE TYPE "IdempotencyState" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Merchant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "shopName" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "qrCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Merchant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "phone" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchantCustomer" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "outstandingPaise" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MerchantCustomer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEntry" (
    "id" TEXT NOT NULL,
    "merchantCustomerId" TEXT NOT NULL,
    "clientTxnId" TEXT NOT NULL,
    "type" "LedgerEntryType" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "status" "LedgerEntryStatus" NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "customerAck" "CustomerAck" NOT NULL DEFAULT 'PENDING',
    "source" "EntrySource" NOT NULL,
    "transcript" TEXT,
    "reversesEntryId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepaymentAllocation" (
    "id" TEXT NOT NULL,
    "repaymentEntryId" TEXT NOT NULL,
    "udhaarEntryId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditAssessment" (
    "id" TEXT NOT NULL,
    "merchantCustomerId" TEXT NOT NULL,
    "band" "ShortlistBand" NOT NULL,
    "score" INTEGER NOT NULL,
    "reasons" JSONB NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditAssessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentRecord" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "scope" JSONB NOT NULL,
    "status" "ConsentStatus" NOT NULL,
    "otpVerifiedAt" TIMESTAMP(3) NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ConsentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LenderAssessment" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "consentId" TEXT NOT NULL,
    "decision" "LenderDecision" NOT NULL,
    "limitPaise" INTEGER NOT NULL,
    "reasons" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LenderAssessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditOffer" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "lenderAssessmentId" TEXT NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'OFFERED',
    "limitPaise" INTEGER NOT NULL,
    "kfs" JSONB NOT NULL,
    "kfsVersion" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostpaidAccount" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "limitPaise" INTEGER NOT NULL,
    "availablePaise" INTEGER NOT NULL,
    "outstandingPaise" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PostpaidAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "clientTxnId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchantSettlement" (
    "id" TEXT NOT NULL,
    "paymentAttemptId" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "status" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MerchantSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostpaidRepayment" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "clientTxnId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostpaidRepayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "state" "IdempotencyState" NOT NULL,
    "responseCode" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("scope","key")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorUserId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "requestId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "phone" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "Merchant_userId_key" ON "Merchant"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Merchant_qrCode_key" ON "Merchant"("qrCode");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_userId_key" ON "Customer"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_phone_key" ON "Customer"("phone");

-- CreateIndex
CREATE INDEX "MerchantCustomer_merchantId_idx" ON "MerchantCustomer"("merchantId");

-- CreateIndex
CREATE UNIQUE INDEX "MerchantCustomer_merchantId_customerId_key" ON "MerchantCustomer"("merchantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_reversesEntryId_key" ON "LedgerEntry"("reversesEntryId");

-- CreateIndex
CREATE INDEX "LedgerEntry_merchantCustomerId_createdAt_idx" ON "LedgerEntry"("merchantCustomerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_merchantCustomerId_clientTxnId_key" ON "LedgerEntry"("merchantCustomerId", "clientTxnId");

-- CreateIndex
CREATE INDEX "RepaymentAllocation_udhaarEntryId_idx" ON "RepaymentAllocation"("udhaarEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "RepaymentAllocation_repaymentEntryId_udhaarEntryId_key" ON "RepaymentAllocation"("repaymentEntryId", "udhaarEntryId");

-- CreateIndex
CREATE INDEX "CreditAssessment_merchantCustomerId_createdAt_idx" ON "CreditAssessment"("merchantCustomerId", "createdAt");

-- CreateIndex
CREATE INDEX "ConsentRecord_customerId_purpose_status_idx" ON "ConsentRecord"("customerId", "purpose", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CreditOffer_lenderAssessmentId_key" ON "CreditOffer"("lenderAssessmentId");

-- CreateIndex
CREATE UNIQUE INDEX "PostpaidAccount_customerId_key" ON "PostpaidAccount"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "PostpaidAccount_offerId_key" ON "PostpaidAccount"("offerId");

-- CreateIndex
CREATE INDEX "PaymentAttempt_merchantId_createdAt_idx" ON "PaymentAttempt"("merchantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_accountId_clientTxnId_key" ON "PaymentAttempt"("accountId", "clientTxnId");

-- CreateIndex
CREATE UNIQUE INDEX "MerchantSettlement_paymentAttemptId_key" ON "MerchantSettlement"("paymentAttemptId");

-- CreateIndex
CREATE UNIQUE INDEX "PostpaidRepayment_accountId_clientTxnId_key" ON "PostpaidRepayment"("accountId", "clientTxnId");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_expiresAt_idx" ON "IdempotencyRecord"("expiresAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- AddForeignKey
ALTER TABLE "Merchant" ADD CONSTRAINT "Merchant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantCustomer" ADD CONSTRAINT "MerchantCustomer_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantCustomer" ADD CONSTRAINT "MerchantCustomer_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_merchantCustomerId_fkey" FOREIGN KEY ("merchantCustomerId") REFERENCES "MerchantCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_reversesEntryId_fkey" FOREIGN KEY ("reversesEntryId") REFERENCES "LedgerEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepaymentAllocation" ADD CONSTRAINT "RepaymentAllocation_repaymentEntryId_fkey" FOREIGN KEY ("repaymentEntryId") REFERENCES "LedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepaymentAllocation" ADD CONSTRAINT "RepaymentAllocation_udhaarEntryId_fkey" FOREIGN KEY ("udhaarEntryId") REFERENCES "LedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditAssessment" ADD CONSTRAINT "CreditAssessment_merchantCustomerId_fkey" FOREIGN KEY ("merchantCustomerId") REFERENCES "MerchantCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LenderAssessment" ADD CONSTRAINT "LenderAssessment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LenderAssessment" ADD CONSTRAINT "LenderAssessment_consentId_fkey" FOREIGN KEY ("consentId") REFERENCES "ConsentRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditOffer" ADD CONSTRAINT "CreditOffer_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditOffer" ADD CONSTRAINT "CreditOffer_lenderAssessmentId_fkey" FOREIGN KEY ("lenderAssessmentId") REFERENCES "LenderAssessment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostpaidAccount" ADD CONSTRAINT "PostpaidAccount_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostpaidAccount" ADD CONSTRAINT "PostpaidAccount_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "CreditOffer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PostpaidAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantSettlement" ADD CONSTRAINT "MerchantSettlement_paymentAttemptId_fkey" FOREIGN KEY ("paymentAttemptId") REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantSettlement" ADD CONSTRAINT "MerchantSettlement_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostpaidRepayment" ADD CONSTRAINT "PostpaidRepayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PostpaidAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money safety CHECK constraints (integer paise, never zero/negative amounts or balances).
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_amountPaise_positive" CHECK ("amountPaise" > 0);
ALTER TABLE "RepaymentAllocation" ADD CONSTRAINT "RepaymentAllocation_amountPaise_positive" CHECK ("amountPaise" > 0);
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_amountPaise_positive" CHECK ("amountPaise" > 0);
ALTER TABLE "MerchantSettlement" ADD CONSTRAINT "MerchantSettlement_amountPaise_positive" CHECK ("amountPaise" > 0);
ALTER TABLE "PostpaidRepayment" ADD CONSTRAINT "PostpaidRepayment_amountPaise_positive" CHECK ("amountPaise" > 0);

ALTER TABLE "MerchantCustomer" ADD CONSTRAINT "MerchantCustomer_outstandingPaise_non_negative" CHECK ("outstandingPaise" >= 0);
ALTER TABLE "PostpaidAccount" ADD CONSTRAINT "PostpaidAccount_outstandingPaise_non_negative" CHECK ("outstandingPaise" >= 0);
ALTER TABLE "PostpaidAccount" ADD CONSTRAINT "PostpaidAccount_availablePaise_bounds" CHECK ("availablePaise" >= 0 AND "availablePaise" <= "limitPaise");
