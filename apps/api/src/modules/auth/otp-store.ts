import { createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../lib/errors';

type Challenge = {
  codeHash: Buffer;
  expiresAt: number;
  attempts: number;
  /** Start of the current one-minute window and how many OTPs were issued in it. */
  windowStart: number;
  issuedInWindow: number;
};

export type OtpStoreOptions = {
  /** Fixed code for the simulated OTP. Real SMS delivery is out of scope for the prototype. */
  code: string;
  ttlSeconds: number;
  maxAttempts: number;
  /** OTPs one phone may request per minute. */
  perPhonePerMinute: number;
  /** Hard cap on pending challenges, so varying phone numbers can't grow memory without bound. */
  maxPending: number;
  now?: () => number;
};

const WINDOW_MS = 60_000;
const hash = (phone: string, code: string) => createHash('sha256').update(`${phone}:${code}`).digest();

/**
 * Pending OTP challenges, one per phone. Codes are stored hashed, are single-use, expire, and
 * lock after `maxAttempts` wrong tries. Requests are limited per phone, and the store is bounded.
 * Nothing here is ever logged. Per-IP limits sit in front of this (see auth routes).
 * shortcut: in-memory, so a restart drops pending OTPs (user just requests again) and it only works
 * with one API instance. Move to a DB table if we ever run more than one.
 */
export class OtpStore {
  private readonly challenges = new Map<string, Challenge>();
  private readonly now: () => number;

  constructor(private readonly opts: OtpStoreOptions) {
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.challenges.size;
  }

  issue(phone: string): Date {
    const now = this.now();
    const prev = this.challenges.get(phone);
    const sameWindow = !!prev && now - prev.windowStart < WINDOW_MS;
    if (sameWindow && prev.issuedInWindow >= this.opts.perPhonePerMinute) {
      throw new AppError('RATE_LIMITED', 'Too many OTP requests for this number. Try again in a minute.');
    }
    if (!prev && this.challenges.size >= this.opts.maxPending) {
      this.sweep();
      if (this.challenges.size >= this.opts.maxPending) {
        throw new AppError('RATE_LIMITED', 'Too many pending OTPs right now. Try again shortly.');
      }
    }
    const expiresAt = now + this.opts.ttlSeconds * 1000;
    this.challenges.set(phone, {
      codeHash: hash(phone, this.opts.code),
      expiresAt,
      attempts: 0,
      windowStart: sameWindow ? prev.windowStart : now,
      issuedInWindow: sameWindow ? prev.issuedInWindow + 1 : 1,
    });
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

  /** Drops expired challenges. Runs on a timer and when the store is full. */
  sweep(): void {
    const now = this.now();
    for (const [phone, c] of this.challenges) if (c.expiresAt <= now) this.challenges.delete(phone);
  }
}
