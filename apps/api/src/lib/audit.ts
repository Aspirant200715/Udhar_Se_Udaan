import type { Prisma } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import type { Tx } from './db';

/** Await inside the mutation's transaction. Include only allowlisted business metadata. */
export function audit(
  tx: Tx,
  action: string,
  entity: { type: string; id: string },
  metadata?: Prisma.InputJsonObject,
  request?: Pick<FastifyRequest, 'id' | 'auth'>,
) {
  return tx.auditLog.create({
    data: {
      action,
      entityType: entity.type,
      entityId: entity.id,
      metadata,
      actorUserId: request?.auth?.userId,
      requestId: request?.id,
    },
  });
}
