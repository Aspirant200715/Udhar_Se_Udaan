import { setTimeout } from 'node:timers/promises';
import { prisma, type Tx } from './db';

const MAX_RETRIES = 3;

function isRetryable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, meta } = error as { code?: unknown; meta?: { code?: unknown } };
  // Prisma maps transaction conflicts to P2034; raw queries can expose the SQLSTATE in meta.
  const sqlState = code === 'P2010' ? meta?.code : code;
  return code === 'P2034' || sqlState === '40P01' || sqlState === '40001';
}

/** Retry the whole transaction. Callbacks may run again and must avoid non-transactional effects. */
export async function withTxRetry<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let retries = 0; ; retries++) {
    try {
      return await prisma.$transaction(fn);
    } catch (error) {
      if (retries === MAX_RETRIES || !isRetryable(error)) throw error;
      await setTimeout(10 * 2 ** retries + Math.random() * 10);
    }
  }
}
