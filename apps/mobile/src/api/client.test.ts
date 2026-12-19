import { describe, expect, it, vi } from 'vitest';
import { api } from './client';

describe('api()', () => {
  it('sends Content-Type only when there is a body (Fastify rejects empty JSON bodies)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: null, requestId: 'r' }) });
    vi.stubGlobal('fetch', fetchMock);
    await api('/v1/consent/abc/revoke', { method: 'POST' });
    await api('/v1/consent', { method: 'POST', body: { a: 1 } });
    expect(fetchMock.mock.calls[0]![1].headers['Content-Type']).toBeUndefined();
    expect(fetchMock.mock.calls[0]![1].body).toBeUndefined();
    expect(fetchMock.mock.calls[1]![1].headers['Content-Type']).toBe('application/json');
    vi.unstubAllGlobals();
  });
});
