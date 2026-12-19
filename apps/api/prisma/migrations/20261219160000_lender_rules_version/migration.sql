-- Which rule set produced each lender decision. Rows written before this column were all simulated-lender-v1.
ALTER TABLE "LenderAssessment" ADD COLUMN "rulesVersion" TEXT NOT NULL DEFAULT 'simulated-lender-v1';
ALTER TABLE "LenderAssessment" ALTER COLUMN "rulesVersion" DROP DEFAULT;
