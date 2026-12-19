import { describe, expect, it, vi } from 'vitest';
import { TranscriptionCache } from './cache';
import type { SttProvider } from './provider';

describe('TranscriptionCache', () => {
  it('single-flights identical audio metadata, separates MIME/language variants, and expires after two minutes', async () => {
    let now = 10_000;
    const provider: SttProvider = { transcribe: vi.fn(async () => ({ transcript: 'same', language: 'en-IN' as const })) };
    const cache = new TranscriptionCache(120_000, 10, () => now);
    const audio = Buffer.from('audio');
    const [first, parallel] = await Promise.all([
      cache.transcribe(audio, 'audio/wav', undefined, provider),
      cache.transcribe(audio, 'audio/wav', undefined, provider),
    ]);
    expect(first).toEqual(parallel);
    expect(provider.transcribe).toHaveBeenCalledOnce();

    await cache.transcribe(audio, 'audio/m4a', undefined, provider);
    await cache.transcribe(audio, 'audio/wav', 'hi-IN', provider);
    expect(provider.transcribe).toHaveBeenCalledTimes(3);

    now += 120_001;
    await cache.transcribe(audio, 'audio/wav', undefined, provider);
    expect(provider.transcribe).toHaveBeenCalledTimes(4);
  });

  it('does not keep failed provider calls in the cache', async () => {
    const provider: SttProvider = {
      transcribe: vi.fn()
        .mockRejectedValueOnce(new Error('provider failed'))
        .mockResolvedValue({ transcript: 'retry', language: 'en-IN' }),
    };
    const cache = new TranscriptionCache();
    await expect(cache.transcribe(Buffer.from('audio'), 'audio/wav', undefined, provider)).rejects.toThrow();
    await expect(cache.transcribe(Buffer.from('audio'), 'audio/wav', undefined, provider)).resolves.toMatchObject({ transcript: 'retry' });
    expect(provider.transcribe).toHaveBeenCalledTimes(2);
  });
});
