import { Writable } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { buildApp, errorLogFields } from '../app';

it('redacts structured auth fields and correlates logs and responses without logging the raw URL', async () => {
  vi.stubEnv('LOG_LEVEL', 'info');
  const lines: string[] = [];
  const app = buildApp({
    logStream: new Writable({
      write(chunk, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    }),
  });
  const token = 'test-token-value';
  const phone = '+919876543210';
  const otp = 'test-otp-value';
  app.post('/test/logging/:phone', async (req) => {
    req.log.info({ token, payload: { session: { phone, otp } }, headers: { authorization: `Bearer ${token}` } }, 'test log');
    return { requestId: req.id };
  });

  try {
    const response = await app.inject({
      method: 'POST',
      url: `/test/logging/${phone}?token=${token}`,
      headers: { authorization: `Bearer ${token}`, 'x-request-id': 'test-correlation' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-request-id']).toBe('test-correlation');
    expect(response.json().requestId).toBe('test-correlation');
    const logs = lines.join('');
    for (const sensitive of [token, otp, phone]) expect(logs).not.toContain(sensitive);
    const records = lines.map((line) => JSON.parse(line));
    expect(records).toContainEqual(expect.objectContaining({
      reqId: 'test-correlation',
      req: { method: 'POST', route: '/test/logging/:phone' },
    }));
    expect(records).toContainEqual(expect.objectContaining({
      msg: 'test log',
      reqId: 'test-correlation',
      token: '[Redacted]',
      payload: { session: { phone: '[Redacted]', otp: '[Redacted]' } },
      headers: { authorization: '[Redacted]' },
    }));

    const invalidId = await app.inject({
      method: 'POST',
      url: '/test/logging/example',
      headers: { 'x-request-id': 'invalid request id' },
    });
    expect(invalidId.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(invalidId.json().requestId).toBe(invalidId.headers['x-request-id']);
  } finally {
    await app.close();
    vi.unstubAllEnvs();
  }
});

it('includes stack diagnostics only outside production', () => {
  const error = new Error('diagnostic-only');
  Object.assign(error, { code: 'TEST_ERROR' });
  expect(errorLogFields(error, false)).toMatchObject({
    errorType: 'Error',
    errorCode: 'TEST_ERROR',
    stack: expect.stringContaining('diagnostic-only'),
  });
  expect(errorLogFields(error, true)).toEqual({ errorType: 'Error', errorCode: 'TEST_ERROR' });
});
