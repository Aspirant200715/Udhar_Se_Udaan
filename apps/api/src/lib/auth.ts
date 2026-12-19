import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Caller, Role } from '@udaan/shared';
import { getConfig } from './config';
import { prisma } from './db';
import { AppError } from './errors';
import { verifyToken, type AuthContext } from './jwt';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by requireAuth. Read it through `authOf(req)` so a missing guard fails loudly. */
    auth?: AuthContext;
  }
}

/** The caller of a guarded route. Throws if the route forgot requireAuth. */
export function authOf(req: FastifyRequest): AuthContext {
  if (!req.auth) throw new AppError('INTERNAL', 'Route used auth without requireAuth');
  return req.auth;
}

export const requireAuth: preHandlerAsyncHookHandler = async (req) => {
  const header = req.headers.authorization;
  const match = header && /^Bearer (\S+)$/.exec(header);
  if (!match?.[1]) throw new AppError('UNAUTHENTICATED', 'Log in to continue');
  req.auth = verifyToken(match[1], getConfig().JWT_SECRET);
};

export function requireRole(...roles: Role[]): preHandlerAsyncHookHandler {
  return async (req) => {
    if (!roles.includes(authOf(req).role)) throw new AppError('FORBIDDEN', 'Your account cannot do this');
  };
}

/** Guards for each caller type in the shared route table. */
export function guardsFor(caller: Caller): preHandlerAsyncHookHandler[] {
  switch (caller) {
    case 'public':
      return [];
    case 'merchant':
      return [requireAuth, requireRole('MERCHANT')];
    case 'customer':
      return [requireAuth, requireRole('CUSTOMER')];
    case 'merchant_or_customer':
      return [requireAuth, requireRole('MERCHANT', 'CUSTOMER')];
    case 'admin':
    case 'internal':
      return [requireAuth, requireRole('ADMIN')];
  }
}

/**
 * Resource-level check for a khata (MerchantCustomer). A merchant may touch only its own khatas,
 * a customer only khatas that are theirs, an admin any. Missing khata → NOT_FOUND, someone else's → FORBIDDEN.
 * Use inside handlers, or as a preHandler via `requireMerchantCustomer(req => req.params.id)`.
 */
export async function assertKhataAccess(auth: AuthContext, merchantCustomerId: string) {
  const khata = await prisma.merchantCustomer.findUnique({
    where: { id: merchantCustomerId },
    select: { id: true, merchantId: true, customerId: true },
  });
  if (!khata) throw new AppError('NOT_FOUND', 'Khata not found');
  const allowed =
    auth.role === 'ADMIN' ||
    (auth.role === 'MERCHANT' && auth.merchantId === khata.merchantId) ||
    (auth.role === 'CUSTOMER' && auth.customerId === khata.customerId);
  if (!allowed) throw new AppError('FORBIDDEN', 'This khata belongs to someone else');
  return khata;
}

export function requireMerchantCustomer(idOf: (req: FastifyRequest) => string | undefined): preHandlerAsyncHookHandler {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    const id = idOf(req);
    if (!id) throw new AppError('VALIDATION_FAILED', 'Khata id is required');
    await assertKhataAccess(authOf(req), id);
  };
}
