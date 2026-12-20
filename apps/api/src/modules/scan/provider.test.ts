import { describe, expect, it, vi } from 'vitest';
import { KhataScanCache } from './cache';
import {
  FallbackKhataScanner,
  GeminiKhataScanner,
  GroqKhataScanner,
  KhataScanRateLimitedError,
  MockKhataScanner,
  parseGeminiJson,
} from './provider';

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const geminiOk = (payload: unknown) =>
  jsonResponse({
    candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
  });

describe('parseGeminiJson', () => {
  it('parses structured entries and strips markdown fences', () => {
    const raw = '```json\n{"entries":[{"rawText":"Sunita 340 udhaar","customerName":"Sunita","amountRupees":340,"type":"UDHAAR","note":"2kg atta","confidence":0.91}],"warnings":[]}\n```';
    const parsed = parseGeminiJson(raw);
    expect(parsed.entries).toEqual([
      {
        rawText: 'Sunita 340 udhaar',
        customerName: 'Sunita',
        amountPaise: 34_000,
        type: 'UDHAAR',
        note: '2kg atta',
        confidence: 0.91,
      },
    ]);
    expect(parsed.warnings).toEqual([]);
  });

  it('drops invalid amounts gracefully to null instead of crashing', () => {
    const parsed = parseGeminiJson(JSON.stringify({
      entries: [{ rawText: 'Ramesh ???', customerName: 'Ramesh', amountRupees: -50, type: 'UNKNOWN', confidence: 1.5 }],
    }));
    expect(parsed.entries[0]).toMatchObject({
      customerName: 'Ramesh',
      amountPaise: null,
      type: null,
      confidence: 1,
    });
  });
});

describe('GeminiKhataScanner', () => {
  it('falls back to the next model on HTTP 429 and remembers the cooldown', async () => {
    let nowMs = 1_000_000;
    const calledUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('gemini-2.5-flash:')) {
        return jsonResponse({ error: { message: 'quota' } }, 429, { 'retry-after': '45' });
      }
      return geminiOk({
        entries: [{ rawText: 'Sunita 250', customerName: 'Sunita', amountRupees: 250, type: 'UDHAAR', note: null, confidence: 0.9 }],
        warnings: [],
      });
    }) as unknown as typeof fetch;

    const scanner = new GeminiKhataScanner(
      'test-key',
      ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
      5_000,
      mockFetch,
      () => nowMs,
    );

    const first = await scanner.scan('aW1hZ2U=', 'image/jpeg', { knownCustomerNames: ['Sunita'] });
    expect(first.model).toBe('gemini-2.5-flash-lite');
    expect(first.entries).toHaveLength(1);
    expect(first.entries[0]?.amountPaise).toBe(25_000);
    expect(first.warnings[0]).toContain('fallback');
    expect(calledUrls).toHaveLength(2);

    // Second call within 45s skips gemini-2.5-flash directly!
    nowMs += 10_000;
    const second = await scanner.scan('b3RoZXI=', 'image/jpeg', { knownCustomerNames: ['Sunita'] });
    expect(second.model).toBe('gemini-2.5-flash-lite');
    expect(calledUrls).toHaveLength(3);
    expect(calledUrls[2]).toContain('gemini-2.5-flash-lite:');
  });

  it('throws KhataScanRateLimitedError when every model is rate-limited', async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ error: { message: 'rate limit' } }, 429, { 'retry-after': '30' }),
    ) as unknown as typeof fetch;

    const scanner = new GeminiKhataScanner('test-key', ['m1', 'm2'], 5_000, mockFetch);
    await expect(scanner.scan('aW1hZ2U=', 'image/jpeg', { knownCustomerNames: [] }))
      .rejects.toBeInstanceOf(KhataScanRateLimitedError);
  });
});

describe('KhataScanCache', () => {
  it('returns cached results for identical photos without calling the provider twice', async () => {
    const provider = new MockKhataScanner();
    const spy = vi.spyOn(provider, 'scan');
    const cache = new KhataScanCache();
    const bytes = Buffer.from('same-photo-bytes');

    const r1 = await cache.scan(bytes, bytes.toString('base64'), 'image/jpeg', { knownCustomerNames: ['Sunita'] }, provider);
    const r2 = await cache.scan(bytes, bytes.toString('base64'), 'image/jpeg', { knownCustomerNames: ['Sunita'] }, provider);

    expect(r1.cached).toBe(false);
    expect(r2.cached).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('GroqKhataScanner & FallbackKhataScanner', () => {
  it('extracts khata entries via Groq OpenAI-compatible vision API', async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                entries: [{ rawText: 'Ramesh 200 jama', customerName: 'Ramesh', amountRupees: 200, type: 'REPAYMENT', note: null, confidence: 0.94 }],
                warnings: [],
              }),
            },
          },
        ],
      }),
    ) as unknown as typeof fetch;

    const groq = new GroqKhataScanner('gsk-test', ['qwen/qwen3.8-27b'], 5_000, mockFetch);
    const result = await groq.scan('aW1hZ2U=', 'image/jpeg', { knownCustomerNames: ['Ramesh'] });
    expect(result.model).toBe('groq:qwen/qwen3.8-27b');
    expect(result.entries[0]).toMatchObject({ customerName: 'Ramesh', amountPaise: 20_000, type: 'REPAYMENT' });
    const sent = JSON.parse((mockFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1].body as string);
    expect(sent).toMatchObject({ reasoning_effort: 'none', response_format: { type: 'json_object' } });
  });

  it('ignores <think> reasoning text around the JSON', () => {
    expect(parseGeminiJson('<think>two rows</think>{"entries":[],"warnings":[]}').entries).toEqual([]);
  });

  it('falls back to the secondary provider when the primary hits rate limit', async () => {
    const rateLimited = new GeminiKhataScanner(
      'k',
      ['m1'],
      5_000,
      vi.fn(async () => jsonResponse({}, 429)) as unknown as typeof fetch,
    );
    const fallback = new FallbackKhataScanner([
      { name: 'Gemini Vision', provider: rateLimited },
      { name: 'Mock', provider: new MockKhataScanner('ok') },
    ]);
    const res = await fallback.scan('aW1hZ2U=', 'image/jpeg', { knownCustomerNames: ['Sunita'] });
    expect(res.model).toBe('mock-khata-v1');
    expect(res.warnings[0]).toContain('scanned with Mock');
  });
});
