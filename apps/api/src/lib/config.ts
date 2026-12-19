import { z } from 'zod';

const DEV_JWT_SECRET = 'change-me-locally';

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    JWT_TTL_SECONDS: z.coerce.number().int().positive().default(7 * 24 * 60 * 60),
    /** Simulated OTP: real SMS delivery is out of scope for the prototype. */
    DEV_OTP: z.string().regex(/^\d{6}$/).default('123456'),
    OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
    /** OTP requests one phone number may make per minute. */
    OTP_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(5),
    /** OTP request + verify calls one IP may make per minute, across all phone numbers. */
    OTP_RATE_LIMIT_PER_IP_PER_MINUTE: z.coerce.number().int().positive().default(20),
    /** Upper bound on pending OTP challenges held in memory. */
    OTP_MAX_PENDING: z.coerce.number().int().positive().default(10_000),
    STT_PROVIDER: z.enum(['mock', 'sarvam', 'gnani']).default('mock'),
    STT_API_KEY: z.string().optional(),
    STT_TIMEOUT_MS: z.coerce.number().int().positive().max(60_000).default(15_000),
    VOICE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
    /** demo: only the seeded demo phones can log in (the public build). open: any known number. */
    LOGIN_MODE: z.enum(['open', 'demo']).default('open'),
    /** Behind a proxy (Render, Fly…): take the client IP from X-Forwarded-For for rate limits. */
    TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  })
  .refine((e) => e.STT_PROVIDER === 'mock' || !!e.STT_API_KEY, {
    path: ['STT_API_KEY'],
    message: 'STT_API_KEY is required when STT_PROVIDER is sarvam or gnani',
  })
  // The OTP is simulated (fixed code). A public server must not let that code open arbitrary accounts.
  .refine((e) => e.NODE_ENV !== 'production' || e.LOGIN_MODE === 'demo', {
    path: ['LOGIN_MODE'],
    message: 'Real SMS OTP is not implemented: set LOGIN_MODE=demo in production',
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.JWT_SECRET !== DEV_JWT_SECRET, {
    path: ['JWT_SECRET'],
    message: 'Set a real JWT_SECRET in production',
  });

export type Config = z.infer<typeof Env>;

let cached: Config | undefined;

/** Reads and validates env once. Throws at startup with a readable message if something is missing. */
export function getConfig(): Config {
  if (cached) return cached;
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${problems}`);
  }
  cached = parsed.data;
  return cached;
}
