import type { FastifyPluginAsync } from 'fastify';
import { getConfig } from '../../lib/config';
import { signToken } from '../../lib/jwt';
import { contract, route } from '../../lib/route';
import { OtpStore } from './otp-store';
import { loginWithPhone } from './service';

// Owner: @Aspirant200715 · Issue #3
// Simulated OTP login and JWT issue. Guards for other modules live in lib/auth.ts.

const RESEND_AFTER_SECONDS = 30;

export type AuthModuleOptions = { otpStore?: OtpStore };

/** One store per app: login and consent (#11) verify OTPs against the same challenges. */
export function createOtpStore(): OtpStore {
  const cfg = getConfig();
  return new OtpStore({
    code: cfg.DEV_OTP,
    ttlSeconds: cfg.OTP_TTL_SECONDS,
    maxAttempts: cfg.OTP_MAX_ATTEMPTS,
    perPhonePerMinute: cfg.OTP_RATE_LIMIT_PER_MINUTE,
    maxPending: cfg.OTP_MAX_PENDING,
  });
}

const routes: FastifyPluginAsync<AuthModuleOptions> = async (app, opts) => {
  const cfg = getConfig();
  const store = opts.otpStore ?? createOtpStore();
  const sweeper = setInterval(() => store.sweep(), 60_000);
  sweeper.unref();
  app.addHook('onClose', async () => clearInterval(sweeper));

  // Two layers: this per-IP cap covers both routes (so cycling phone numbers or guessing OTPs across
  // numbers is bounded), and OtpStore limits requests per phone and caps pending challenges.
  const rateLimit = {
    rateLimit: { max: cfg.OTP_RATE_LIMIT_PER_IP_PER_MINUTE, timeWindow: '1 minute', keyGenerator: (req: { ip: string }) => `otp-ip:${req.ip}` },
  };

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
