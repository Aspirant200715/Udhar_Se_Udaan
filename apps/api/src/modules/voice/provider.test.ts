import { describe, expect, it, vi } from 'vitest';
import { GnaniSttProvider, SarvamSttProvider, SttProviderError } from './provider';

describe('SarvamSttProvider', () => {
  it('sends audio to the Sarvam endpoint and returns a validated transcript', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      transcript: 'मीना को 250 रुपये उधार',
      language_code: 'hi-IN',
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const provider = new SarvamSttProvider('test-key', 1_000, request);

    await expect(provider.transcribe(Buffer.from('audio'), 'audio/wav', 'hi-IN')).resolves.toEqual({
      transcript: 'मीना को 250 रुपये उधार',
      language: 'hi-IN',
    });
    expect(request).toHaveBeenCalledOnce();
    const [, init] = request.mock.calls[0]!;
    expect(init?.headers).toEqual({ 'api-subscription-key': 'test-key' });
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get('model')).toBe('saaras:v4');
    expect((init?.body as FormData).get('mode')).toBe('transcribe');
    expect((init?.body as FormData).get('language_code')).toBe('hi-IN');
  });

  it('turns a timed out provider request into a safe provider error', async () => {
    const request = vi.fn<typeof fetch>((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
    const provider = new SarvamSttProvider('test-key', 10, request);
    await expect(provider.transcribe(Buffer.from('audio'), 'audio/wav')).rejects.toBeInstanceOf(SttProviderError);
  });

  it('rejects unsuccessful or malformed provider responses', async () => {
    const failed = new SarvamSttProvider('key', 1_000, vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 })));
    await expect(failed.transcribe(Buffer.from('audio'), 'audio/wav')).rejects.toThrow(/HTTP 503/u);
    const malformed = new SarvamSttProvider('key', 1_000, vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ transcript: '  ' }), { status: 200 }),
    ));
    await expect(malformed.transcribe(Buffer.from('audio'), 'audio/wav')).rejects.toThrow(/no transcript/u);
  });
});

describe('GnaniSttProvider', () => {
  const ok = (body: object) => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));

  it('sends m4a audio to Vachana with digits formatting and returns the detected language', async () => {
    const request = ok({ success: true, request_id: 'r1', transcript: 'सुनीता दीदी ₹340 उधार', model: 'prisma-v3.0', detected_language_code: 'hi-IN' });
    const provider = new GnaniSttProvider('gnani-key', 1_000, request);
    await expect(provider.transcribe(Buffer.from('audio'), 'audio/m4a', 'hi-IN')).resolves.toEqual({
      transcript: 'सुनीता दीदी ₹340 उधार', language: 'hi-IN',
    });
    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe('https://api.vachana.ai/stt/v3');
    expect(init?.headers).toEqual({ 'X-API-Key-ID': 'gnani-key' });
    const form = init?.body as FormData;
    expect(form.get('model')).toBe('prisma-v3.0');
    expect(form.get('format')).toBe('transcribe');
    expect(form.get('language_code')).toBe('hi-IN,en-IN');
    expect((form.get('audio_file') as File).name).toBe('audio.m4a');
  });

  it('lets Gnani detect the language without a hint, and names mp4 audio as m4a', async () => {
    const request = ok({ success: true, transcript: 'ರಮೇಶ್ 200 ಸಾಲ', detected_language_code: 'kn-IN' });
    const provider = new GnaniSttProvider('k', 1_000, request);
    await expect(provider.transcribe(Buffer.from('audio'), 'audio/mp4')).resolves.toEqual({ transcript: 'ರಮೇಶ್ 200 ಸಾಲ', language: 'kn-IN' });
    const form = request.mock.calls[0]![1]?.body as FormData;
    expect(form.get('language_code')).toBe('indic-auto');
    expect((form.get('audio_file') as File).name).toBe('audio.m4a');
  });

  it('turns HTTP errors, rate limits, timeouts and empty transcripts into provider errors', async () => {
    for (const status of [401, 429, 503, 504]) {
      const provider = new GnaniSttProvider('k', 1_000, vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status })));
      await expect(provider.transcribe(Buffer.from('a'), 'audio/m4a')).rejects.toThrow(new RegExp(`HTTP ${status}`));
    }
    await expect(new GnaniSttProvider('k', 1_000, ok({ success: true, transcript: '' })).transcribe(Buffer.from('a'), 'audio/m4a'))
      .rejects.toThrow(/no transcript/u);
    const hanging = vi.fn<typeof fetch>((_i, init) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
    await expect(new GnaniSttProvider('k', 10, hanging).transcribe(Buffer.from('a'), 'audio/m4a')).rejects.toBeInstanceOf(SttProviderError);
  });

  it('sends the shop\'s customer names as keyterms so they are heard correctly', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ success: true, transcript: 'Sunita Devi 340 रुपये उधार' }), { status: 200 }));
    await new GnaniSttProvider('k', 1_000, request).transcribe(Buffer.from('a'), 'audio/m4a', 'hi-IN', ['Sunita didi', 'Ramesh']);
    expect((request.mock.calls[0]![1]?.body as FormData).get('keyterms')).toBe('["Sunita didi","Ramesh"]');
    await new GnaniSttProvider('k', 1_000, request).transcribe(Buffer.from('a'), 'audio/m4a');
    expect((request.mock.calls[1]![1]?.body as FormData).get('keyterms')).toBeNull();
  });
});
