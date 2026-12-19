// Demo data for local dev and the pitch demo: 1 merchant, 12 customers and ~90 days of khata.
import { PrismaClient } from '@prisma/client';
import { loadEnv } from './env';
import { resetDemoData } from './seed-data';

loadEnv();

const prisma = new PrismaClient();

resetDemoData(prisma)
  .then((summary) => {
    console.log(
      `Seeded ${summary.merchantName}: ${summary.customerCount} customers, ${summary.entryCount} ledger entries ` +
        `(${summary.repaymentCount} repayments, ${summary.allocationCount} allocations, ` +
        `${summary.disputedCount} disputed, ${summary.draftCount} draft, ${summary.adjustmentCount} reversal adjustment). ` +
        `Demo login: ${summary.merchantPhone} (merchant), ${summary.demoCustomer.phone} (customer).`,
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
