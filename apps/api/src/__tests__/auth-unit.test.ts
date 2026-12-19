import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { AppError } from '../lib/errors';
import { signToken, verifyToken, type AuthContext } from '../lib/jwt';
import { checkResponse } from '../lib/response-check';
import { OtpStore } from '../modules/auth/otp-store';

const SECRET = 'unit-test-secret-0123456789';
const merchant: AuthContext = { userId: 'u1', role: 'MERCHANT', merchantId: 'm1', customerId: null };

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof AppError ? `${e.code}: ${e.message}` : String(e);
  }
  return 'no error';
};

describe('JWT', () => {
  it('round-trips the auth context', () => {
    const { token, expiresAt } = signToken(merchant, SECRET, 60);
    expect(verifyToken(token, SECRET)).toEqual(merchant);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects a token signed with another secret', () => {
    const { token } = signToken(merchant, 'another-secret-0123456789', 60);
    expect(code(() => verifyToken(token, SECRET))).toBe('UNAUTHENTICATED: Invalid session token');
  });

  it('rejects a tampered payload', () => {
    const { token } = signToken(merchant, SECRET, 60);
    const [h, , s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'u1', role: 'ADMIN', mid: null, cid: null })).toString('base64url');
    expect(code(() => verifyToken(`${h}.${forged}.${s}`, SECRET))).toMatch(/^UNAUTHENTICATED/);
  });

  it('rejects alg=none', () => {
    const none = jwt.sign({ sub: 'u1', role: 'ADMIN', mid: null, cid: null }, '', {
      algorithm: 'none', issuer: 'udaan-api', audience: 'udaan-app',
    });
    expect(code(() => verifyToken(none, SECRET))).toMatch(/^UNAUTHENTICATED/);
  });

  it('says so when the session expired', () => {
    const expired = jwt.sign(
      { sub: 'u1', role: 'MERCHANT', mid: 'm1', cid: null, exp: Math.floor(Date.now() / 1000) - 10 },
      SECRET,
      { algorithm: 'HS256', issuer: 'udaan-api', audience: 'udaan-app' },
    );
    expect(code(() => verifyToken(expired, SECRET))).toBe('UNAUTHENTICATED: Session expired, please log in again');
  });

  it('rejects a token for another audience', () => {
    const other = jwt.sign({ sub: 'u1', role: 'MERCHANT', mid: 'm1', cid: null }, SECRET, { algorithm: 'HS256', issuer: 'udaan-api', audience: 'someone-else' });
    expect(code(() => verifyToken(other, SECRET))).toMatch(/^UNAUTHENTICATED/);
  });
});

describe('OtpStore', () => {
  const phone = '+919900000099';
  const make = (now: { t: number }, over: Partial<{ perPhonePerMinute: number; maxPending: number }> = {}) =>
    new OtpStore({ code: '123456', ttlSeconds: 300, maxAttempts: 3, perPhonePerMinute: 5, maxPending: 100, ...over, now: () => now.t });

  it('needs a request before verify', () => {
    expect(code(() => make({ t: 0 }).verify(phone, '123456'))).toMatch(/not requested/);
  });

  it('accepts the right code once', () => {
    const store = make({ t: 0 });
    store.issue(phone);
    expect(code(() => store.verify(phone, '123456'))).toBe('no error');
    expect(code(() => store.verify(phone, '123456'))).toMatch(/not requested/);
  });

  it('locks after too many wrong codes, even if the right one comes next', () => {
    const store = make({ t: 0 });
    store.issue(phone);
    for (let i = 0; i < 3; i++) expect(code(() => store.verify(phone, '000000'))).toBe('UNAUTHENTICATED: Wrong OTP');
    expect(code(() => store.verify(phone, '123456'))).toMatch(/Too many wrong attempts/);
  });

  it('expires', () => {
    const clock = { t: 0 };
    const store = make(clock);
    store.issue(phone);
    clock.t = 300_001;
    expect(code(() => store.verify(phone, '123456'))).toMatch(/expired/);
  });

  it('limits requests per phone per minute, then allows again', () => {
    const clock = { t: 0 };
    const store = make(clock, { perPhonePerMinute: 2 });
    store.issue(phone);
    store.issue(phone);
    expect(code(() => store.issue(phone))).toMatch(/^RATE_LIMITED/);
    clock.t = 60_001;
    expect(code(() => store.issue(phone))).toBe('no error');
  });

  it('caps pending challenges and frees space once old ones expire', () => {
    const clock = { t: 0 };
    const store = make(clock, { maxPending: 2 });
    store.issue('+919900000001');
    store.issue('+919900000002');
    expect(code(() => store.issue('+919900000003'))).toMatch(/^RATE_LIMITED: Too many pending/);
    // An existing phone can still re-request while full.
    expect(code(() => store.issue('+919900000001'))).toBe('no error');
    clock.t = 300_001;
    expect(code(() => store.issue('+919900000003'))).toBe('no error');
    expect(store.size).toBe(1);
  });

  it('keeps challenges per phone', () => {
    const store = make({ t: 0 });
    store.issue(phone);
    expect(code(() => store.verify('+919900000098', '123456'))).toMatch(/not requested/);
    expect(code(() => store.verify(phone, '123456'))).toBe('no error');
  });
});

describe('response check', () => {
  const schema = z.object({
    id: z.string(),
    items: z.array(z.object({ amountPaise: z.number().int() })),
    settlement: z.object({ status: z.string() }).nullable(),
  });
  const good = { id: 'p1', items: [{ amountPaise: 100 }], settlement: null };

  it('accepts exactly the contract shape', () => {
    expect(checkResponse(schema, good, true).success).toBe(true);
  });

  it('rejects unexpected fields at any depth when strict', () => {
    expect(checkResponse(schema, { ...good, passwordHash: 'x' }, true).success).toBe(false);
    expect(checkResponse(schema, { ...good, items: [{ amountPaise: 1, internal: true }] }, true).success).toBe(false);
    expect(checkResponse(schema, { ...good, settlement: { status: 'SETTLED', secret: 1 } }, true).success).toBe(false);
  });

  it('strips unexpected fields when lenient (production) so they are never sent', () => {
    const r = checkResponse(schema, { ...good, passwordHash: 'x', items: [{ amountPaise: 1, internal: true }] }, false);
    expect(r.success && r.data).toEqual({ id: 'p1', items: [{ amountPaise: 1 }], settlement: null });
  });

  it('still rejects a wrong shape when lenient', () => {
    expect(checkResponse(schema, { id: 'p1' }, false).success).toBe(false);
  });
});

describe('LOGIN_MODE=demo', () => {
  it('lets only the seeded demo shop and customers log in', async () => {
    const { isLoginAllowed } = await import('../modules/auth/routes');
    expect(isLoginAllowed('+919900000001', 'demo')).toBe(true);
    expect(isLoginAllowed('+919900000002', 'demo')).toBe(true);
    expect(isLoginAllowed('+919812345678', 'demo')).toBe(false);
    expect(isLoginAllowed('+919812345678', 'open')).toBe(true);
  });
});
