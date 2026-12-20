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
    /** auto: uses Gemini + Groq fallback when keys are set, else falls back to mock so deploys never crash on boot. */
    KHATA_SCAN_PROVIDER: z.enum(['auto', 'gemini', 'groq', 'mock']).default('auto'),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODELS: z.string().default('gemini-2.5-flash,gemini-2.5-flash-lite,gemini-2.0-flash,gemini-2.0-flash-lite'),
    GROQ_API_KEY: z.string().optional(),
    /** Text models for voice understanding, tried in order; a busy or retired one is skipped. */
    GROQ_TEXT_MODELS: z.string().default('llama-3.3-70b-versatile,openai/gpt-oss-20b,llama-3.1-8b-instant'),
    // Llama 4 vision was retired on Groq in July 2026; Qwen 3.8 is its public vision model.
    GROQ_VISION_MODELS: z.string().default('qwen/qwen3.8-27b'),
    KHATA_SCAN_TIMEOUT_MS: z.coerce.number().int().positive().max(60_000).default(25_000),
    KHATA_SCAN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
    /** demo: only the seeded demo phones can log in (the public build). open: any known number. */
    LOGIN_MODE: z.enum(['open', 'demo']).default('open'),
    /** Behind a proxy (Render, Fly…): take the client IP from X-Forwarded-For for rate limits. */
    TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  })
  .refine((e) => e.STT_PROVIDER === 'mock' || !!e.STT_API_KEY, {
    path: ['STT_API_KEY'],
    message: 'STT_API_KEY is required when STT_PROVIDER is sarvam or gnani',
  })
  .refine((e) => e.KHATA_SCAN_PROVIDER !== 'gemini' || !!e.GEMINI_API_KEY, {
    path: ['GEMINI_API_KEY'],
    message: 'GEMINI_API_KEY is required when KHATA_SCAN_PROVIDER is gemini',
  })
  .refine((e) => e.KHATA_SCAN_PROVIDER !== 'groq' || !!e.GROQ_API_KEY, {
    path: ['GROQ_API_KEY'],
    message: 'GROQ_API_KEY is required when KHATA_SCAN_PROVIDER is groq',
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
