import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../../prisma/env';

loadEnv();

/** DB tests run when DATABASE_URL is configured (CI sets it; local dev gets it from apps/api/.env). */
export const hasDatabase = Boolean(process.env.DATABASE_URL);

export function createTestPrisma(): PrismaClient {
  return new PrismaClient();
}
