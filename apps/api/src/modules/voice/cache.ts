import { createHash } from 'node:crypto';
import type { SttProvider, SupportedLanguage, Transcription } from './provider';

const DEFAULT_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1_000;

type CacheEntry = {
  promise: Promise<Transcription>;
  expiresAt: number;
};

/** Short-lived single-flight cache: duplicate audio avoids duplicate external transcription calls. */
export class TranscriptionCache {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(
    private readonly ttlMs = DEFAULT_TTL_MS,
    private readonly maxEntries = MAX_CACHE_ENTRIES,
    private readonly now: () => number = Date.now,
  ) {}

  transcribe(
    audio: Buffer,
    mimeType: string,
    languageHint: SupportedLanguage | undefined,
    provider: SttProvider,
    keyterms: string[] = [],
  ): Promise<Transcription> {
    this.pruneExpired();
    const hash = createHash('sha256').update(audio).digest('hex');
    const key = `${hash}:${mimeType}:${languageHint ?? ''}:${keyterms.join('|')}`;
    const existing = this.entries.get(key);
    if (existing && existing.expiresAt > this.now()) return existing.promise;

    const entry: CacheEntry = {
      promise: Promise.resolve().then(() => provider.transcribe(audio, mimeType, languageHint, keyterms)),
      expiresAt: this.now() + this.ttlMs,
    };
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
    entry.promise = entry.promise.then(
      (result) => {
        if (this.entries.get(key) === entry) entry.expiresAt = this.now() + this.ttlMs;
        return result;
      },
      (error: unknown) => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
        throw error;
      },
    );
    return entry.promise;
  }

  private pruneExpired() {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }
}
