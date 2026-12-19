import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { IDEMPOTENCY_HEADER } from '@udaan/shared';
import { DEMO_PROFILES, resetDemoData } from '../../prisma/seed-data';
import { buildApp } from '../../src/app';
import { getConfig } from '../../src/lib/config';
import { prisma } from '../../src/lib/db';
import { signToken } from '../../src/lib/jwt';

export const DEMO_QR = 'upi://pay?pa=ganeshkirana@demo';
export const OTP = getConfig().DEV_OTP;
export type Actor = { token: string; userId: string; customerId?: string; merchantId?: string };

/**
 * Demo data as `npm run demo:reset` leaves it: only the seeded khata history, and no consent, offers,
 * accounts or payments. Each E2E file runs it before and after, so the next suite starts clean.
 */
export async function resetDemo() {
  return resetDemoData(prisma);
}

/** The API exactly as it runs, plus one test hook that drops a response after the server committed. */
export async function startApp(): Promise<FastifyInstance> {
  const app = buildApp();
  app.addHook('onSend', async (req, _reply, payload) => (req.headers['x-test-drop-response'] ? '' : payload));
  await app.ready();
  return app;
}

export function client(app: FastifyInstance) {
  const call = (method: 'GET' | 'POST', url: string, who?: Actor | null, payload?: unknown, opts: { key?: string | null; drop?: boolean } = {}) => {
    const key = opts.key === undefined ? randomUUID() : opts.key;
    return app.inject({
      method,
      url,
      headers: {
        ...(who ? { authorization: `Bearer ${who.token}` } : {}),
        ...(method === 'POST' && key && who ? { [IDEMPOTENCY_HEADER]: key } : {}),
        ...(opts.drop ? { 'x-test-drop-response': '1' } : {}),
      },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  };
  const data = <T = any>(res: LightMyRequestResponse): T => {
    const body = res.json();
    if (!body.ok) throw new Error(`${res.statusCode} ${body.error.code}: ${body.error.message}`);
    return body.data as T;
  };
  /** Real OTP login through the public endpoints. */
  const login = async (phone: string): Promise<Actor> => {
    data(await call('POST', '/v1/auth/otp/request', null, { phone }));
    const session = data(await call('POST', '/v1/auth/otp/verify', null, { phone, otp: OTP }));
    return { token: session.token, userId: session.user.id, customerId: session.customerId ?? undefined, merchantId: session.merchantId ?? undefined };
  };
  return { call, data, login };
}

/** Admin for the internal settle route and the consistency check (there is no public admin login). */
export async function adminActor(): Promise<Actor> {
  const phone = '+916000000099';
  const user = await prisma.user.upsert({ where: { phone }, update: {}, create: { phone, role: 'ADMIN', name: 'Demo ops' } });
  return { userId: user.id, token: signToken({ userId: user.id, role: 'ADMIN', merchantId: null, customerId: null }, getConfig().JWT_SECRET, 3600).token };
}

export const demoPhone = (key: string) => DEMO_PROFILES.find((p) => p.key === key)!.phone;
export const txn = (prefix: string) => `${prefix}-${randomUUID()}`;
