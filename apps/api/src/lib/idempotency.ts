import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { AppError } from './errors';

const TTL_MS = 24 * 60 * 60 * 1000;

export type Stored = { status: number; body: unknown };

/**
 * Runs `handler` at most once per (scope, key).
 * - First call claims the key (INSERT; the primary key makes concurrent claims race-safe).
 * - Same key + same payload after completion: replays the stored response.
 * - Same key + different payload: IDEMPOTENCY_KEY_REUSED.
 * - Same key while the first call is still running: REQUEST_IN_PROGRESS (client retries later).
 * If the handler throws, the claim is released so a retry can run again.
 */
export async function withIdempotency(
  scope: string,
  key: string | undefined,
  payload: unknown,
  handler: () => Promise<Stored>,
): Promise<Stored> {
  if (!key) throw new AppError('VALIDATION_FAILED', 'Idempotency-Key header is required');
  const requestHash = createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex');

  try {
    await prisma.idempotencyRecord.create({
      data: { scope, key, requestHash, state: 'IN_PROGRESS', expiresAt: new Date(Date.now() + TTL_MS) },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    const existing = await prisma.idempotencyRecord.findUniqueOrThrow({ where: { scope_key: { scope, key } } });
    if (existing.requestHash !== requestHash) throw new AppError('IDEMPOTENCY_KEY_REUSED', 'Key was used with a different request');
    if (existing.state === 'IN_PROGRESS') throw new AppError('REQUEST_IN_PROGRESS', 'Original request is still running');
    return { status: existing.responseCode ?? 200, body: existing.responseBody };
  }

  try {
    const result = await handler();
    await prisma.idempotencyRecord.update({
      where: { scope_key: { scope, key } },
      data: { state: 'COMPLETED', responseCode: result.status, responseBody: result.body as Prisma.InputJsonValue },
    });
    return result;
  } catch (e) {
    await prisma.idempotencyRecord.delete({ where: { scope_key: { scope, key } } }).catch(() => undefined);
    throw e;
  }
}
