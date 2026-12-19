import { createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../lib/errors';

type Challenge = { codeHash: Buffer; expiresAt: number; attempts: number };

export type OtpStoreOptions = {
  /** Fixed code for the simulated OTP. Real SMS delivery is out of scope for the prototype. */
  code: string;
  ttlSeconds: number;
  maxAttempts: number;
  now?: () => number;
};

const hash = (phone: string, code: string) => createHash('sha256').update(`${phone}:${code}`).digest();

/**
 * Pending OTP challenges, one per phone. Codes are stored hashed, are single-use, expire, and
 * lock after `maxAttempts` wrong tries. Nothing here is ever logged.
 * shortcut: in-memory, so a restart drops pending OTPs (user just requests again) and it only works
 * with one API instance. Move to a DB table if we ever run more than one.
 */
export class OtpStore {
  private readonly challenges = new Map<string, Challenge>();
  private readonly now: () => number;

  constructor(private readonly opts: OtpStoreOptions) {
    this.now = opts.now ?? Date.now;
  }

  issue(phone: string): Date {
    const expiresAt = this.now() + this.opts.ttlSeconds * 1000;
    this.challenges.set(phone, { codeHash: hash(phone, this.opts.code), expiresAt, attempts: 0 });
    return new Date(expiresAt);
  }

  /** Consumes the challenge on success. Throws UNAUTHENTICATED otherwise. */
  verify(phone: string, code: string): void {
    const c = this.challenges.get(phone);
    if (!c || c.expiresAt <= this.now()) {
      this.challenges.delete(phone);
      throw new AppError('UNAUTHENTICATED', 'OTP expired or not requested. Request a new one.');
    }
    if (c.attempts >= this.opts.maxAttempts) {
      this.challenges.delete(phone);
      throw new AppError('UNAUTHENTICATED', 'Too many wrong attempts. Request a new OTP.');
    }
    if (!timingSafeEqual(c.codeHash, hash(phone, code))) {
      c.attempts += 1;
      throw new AppError('UNAUTHENTICATED', 'Wrong OTP');
    }
    this.challenges.delete(phone);
  }

  /** Drops expired challenges so the map can't grow without bound. */
  sweep(): void {
    const now = this.now();
    for (const [phone, c] of this.challenges) if (c.expiresAt <= now) this.challenges.delete(phone);
  }
}
