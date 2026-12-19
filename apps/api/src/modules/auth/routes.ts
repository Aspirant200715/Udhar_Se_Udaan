import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { getConfig } from '../../lib/config';
import { signToken } from '../../lib/jwt';
import { contract, route } from '../../lib/route';
import { OtpStore } from './otp-store';
import { loginWithPhone } from './service';

// Owner: @Aspirant200715 · Issue #3
// Simulated OTP login and JWT issue. Guards for other modules live in lib/auth.ts.

const RESEND_AFTER_SECONDS = 30;

export type AuthModuleOptions = { otpStore?: OtpStore };

/** Rate-limit per phone number (falls back to IP when the body has none). */
const perPhone = (req: FastifyRequest) => {
  const phone = (req.body as { phone?: unknown } | undefined)?.phone;
  return typeof phone === 'string' ? `otp:${phone}` : `otp-ip:${req.ip}`;
};

const routes: FastifyPluginAsync<AuthModuleOptions> = async (app, opts) => {
  const cfg = getConfig();
  const store =
    opts.otpStore ?? new OtpStore({ code: cfg.DEV_OTP, ttlSeconds: cfg.OTP_TTL_SECONDS, maxAttempts: cfg.OTP_MAX_ATTEMPTS });
  const sweeper = setInterval(() => store.sweep(), 60_000);
  sweeper.unref();
  app.addHook('onClose', async () => clearInterval(sweeper));

  const rateLimit = { rateLimit: { max: cfg.OTP_RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute', keyGenerator: perPhone } };

  route(
    app,
    contract('POST', '/v1/auth/otp/request'),
    async ({ body }) => {
      // Same response whether or not the number has an account, so this can't be used to probe numbers.
      const expiresAt = store.issue(body.phone);
      return { expiresAt: expiresAt.toISOString(), resendAfterSeconds: RESEND_AFTER_SECONDS };
    },
    { config: rateLimit },
  );

  route(
    app,
    contract('POST', '/v1/auth/otp/verify'),
    async ({ body }) => {
      store.verify(body.phone, body.otp);
      const { auth, user } = await loginWithPhone(body.phone);
      const { token, expiresAt } = signToken(auth, cfg.JWT_SECRET, cfg.JWT_TTL_SECONDS);
      return { token, expiresAt: expiresAt.toISOString(), user, merchantId: auth.merchantId, customerId: auth.customerId };
    },
    { config: rateLimit },
  );
};

export default routes;
