import jwt from 'jsonwebtoken';
import type { Role } from '@udaan/shared';
import { AppError } from './errors';

const ISSUER = 'udaan-api';
const AUDIENCE = 'udaan-app';

/** What every authenticated request knows about its caller. */
export type AuthContext = {
  userId: string;
  role: Role;
  merchantId: string | null;
  customerId: string | null;
};

type Claims = { sub: string; role: Role; mid: string | null; cid: string | null };

export function signToken(ctx: AuthContext, secret: string, ttlSeconds: number): { token: string; expiresAt: Date } {
  const claims: Claims = { sub: ctx.userId, role: ctx.role, mid: ctx.merchantId, cid: ctx.customerId };
  const token = jwt.sign(claims, secret, { algorithm: 'HS256', expiresIn: ttlSeconds, issuer: ISSUER, audience: AUDIENCE });
  return { token, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
}

/** Throws UNAUTHENTICATED for any bad token. Only HS256 is accepted, so `alg: none` and swapped algorithms fail. */
export function verifyToken(token: string, secret: string): AuthContext {
  try {
    const p = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE }) as jwt.JwtPayload & Claims;
    if (typeof p.sub !== 'string' || !['MERCHANT', 'CUSTOMER', 'ADMIN'].includes(p.role)) throw new Error('bad claims');
    return { userId: p.sub, role: p.role, merchantId: p.mid ?? null, customerId: p.cid ?? null };
  } catch (e) {
    if (e instanceof jwt.TokenExpiredError) throw new AppError('UNAUTHENTICATED', 'Session expired, please log in again');
    throw new AppError('UNAUTHENTICATED', 'Invalid session token');
  }
}
