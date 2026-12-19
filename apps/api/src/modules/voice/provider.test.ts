import { describe, expect, it, vi } from 'vitest';
import { SarvamSttProvider, SttProviderError } from './provider';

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
