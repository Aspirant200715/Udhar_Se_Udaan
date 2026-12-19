import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { IDEMPOTENCY_HEADER } from '@udaan/shared';
import { authOf } from './auth';
import { prisma, type Tx } from './db';
import { AppError } from './errors';
import { withTxRetry } from './tx';

const TTL_MS = 24 * 60 * 60 * 1000;
const STALE_MS = 2 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export type Stored = { status: number; body: unknown };

/** The claim is visible outside the transaction; the business writes and replay commit together. */
export async function withIdempotency(
  scope: string,
  key: string | undefined,
  payload: unknown,
  handler: (tx: Tx) => Promise<Stored>,
): Promise<Stored> {
  if (!key || key.length < 8 || key.length > 128) {
    throw new AppError('VALIDATION_FAILED', 'Provide one Idempotency-Key header (8–128 characters)');
  }
  const requestHash = hashPayload(payload);

  const pk = { scope, key };
  const claim = await claimKey(pk, requestHash);
  if ('response' in claim) return claim.response;

  // createdAt is the claim generation: a stale owner cannot finish or delete a replacement.
  const owner = { ...pk, state: 'IN_PROGRESS', createdAt: claim.createdAt } as const;
  try {
    return await withTxRetry(async (tx) => {
      const result = await handler(tx);
      const body = JSON.parse(JSON.stringify(result.body)) as Prisma.JsonValue;
      const completed = await tx.idempotencyRecord.updateMany({
        where: owner,
        data: {
          state: 'COMPLETED',
          responseCode: result.status,
          responseBody: body === null ? Prisma.JsonNull : (body as Prisma.InputJsonValue),
        },
      });
      if (!completed.count) throw new AppError('REQUEST_IN_PROGRESS', 'The original claim is no longer active');
      return { status: result.status, body };
    });
  } catch (error) {
    // Preserve the original error if cleanup fails; a stranded claim can still be reclaimed.
    await prisma.idempotencyRecord.deleteMany({ where: owner }).catch(() => undefined);
    throw error;
  }
}

function hashPayload(payload: unknown): string {
  let json: string;
  try {
    json = JSON.stringify(payload ?? null, (_key, value: unknown) => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
      const object = value as Record<string, unknown>;
      return Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]));
    });
  } catch (error) {
    if (error instanceof RangeError) throw new AppError('VALIDATION_FAILED', 'Request payload is nested too deeply');
    throw error;
  }
  return createHash('sha256').update(json).digest('hex');
}

async function claimKey(pk: { scope: string; key: string }, requestHash: string): Promise<
  { response: Stored } | { createdAt: Date }
> {
  for (;;) {
    const now = Date.now();
    const fresh = {
      requestHash,
      state: 'IN_PROGRESS',
      createdAt: new Date(now),
      expiresAt: new Date(now + TTL_MS),
    } as const;
    try {
      await prisma.idempotencyRecord.create({ data: { ...pk, ...fresh } });
      return { createdAt: fresh.createdAt };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }

    const existing = await prisma.idempotencyRecord.findUnique({ where: { scope_key: pk } });
    if (!existing) continue; // Released or swept between the insert and read.

    if (existing.expiresAt.getTime() > now) {
      if (existing.requestHash !== requestHash) {
        throw new AppError('IDEMPOTENCY_KEY_REUSED', 'Key was used with a different request');
      }
      if (existing.state === 'COMPLETED') {
        return { response: { status: existing.responseCode ?? 200, body: existing.responseBody } };
      }
      if (now - existing.createdAt.getTime() < STALE_MS) {
        throw new AppError('REQUEST_IN_PROGRESS', 'Original request is still running');
      }
    }

    const reclaimed = await prisma.idempotencyRecord.updateMany({
      where: { ...pk, state: existing.state, createdAt: existing.createdAt },
      data: { ...fresh, responseCode: null, responseBody: Prisma.DbNull },
    });
    if (reclaimed.count) return { createdAt: fresh.createdAt };
  }
}

/** Run an authenticated route's mutation using the supplied transaction for every write. */
export function idempotentRoute<Input extends {
  req: FastifyRequest;
  params: unknown;
  query: unknown;
}>(
  handler: (input: Input, tx: Tx) => Promise<Stored>,
) {
  return (input: Input) => {
    const { req, params, query } = input;
    const scope = `${authOf(req).userId}:${req.method} ${req.routeOptions.url}`;
    const name = IDEMPOTENCY_HEADER.toLowerCase();
    const { rawHeaders } = req.raw;
    let key: string | undefined;
    for (let index = 0; index < rawHeaders.length; index += 2) {
      if (rawHeaders[index]?.toLowerCase() !== name) continue;
      if (key !== undefined) throw new AppError('VALIDATION_FAILED', `Provide only one ${IDEMPOTENCY_HEADER} header`);
      key = rawHeaders[index + 1];
    }
    return withIdempotency(scope, key, { params, query, body: req.body }, (tx) => handler(input, tx));
  };
}

function deleteExpiredIdempotencyRecords() {
  return prisma.idempotencyRecord.deleteMany({ where: { expiresAt: { lte: new Date() } } });
}

/** Sweep on an interval without overlapping runs or keeping the process alive. */
export function startIdempotencyCleanup(onError: (error: unknown) => void) {
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    pending ??= deleteExpiredIdempotencyRecords()
      .then(() => undefined, onError)
      .finally(() => { pending = undefined; });
  }, CLEANUP_INTERVAL_MS);
  timer.unref();

  return async () => {
    clearInterval(timer);
    await pending;
  };
}
