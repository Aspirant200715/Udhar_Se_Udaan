import { createHash } from 'node:crypto';
import type { KhataScanProvider, RawKhataScan, ScanOptions } from './provider';

const DEFAULT_TTL_MS = 30 * 60 * 1000; // 30 min: protects Gemini free-tier quota on retries/demos
const MAX_CACHE_ENTRIES = 50;

type CacheEntry = {
  promise: Promise<RawKhataScan>;
  expiresAt: number;
  resolved: boolean;
};

/**
 * Single-flight SHA-256 cache for paper khata scans.
 * Re-scanning or retrying the same photo returns immediately without burning Gemini API quota.
 */
export class KhataScanCache {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(
    private readonly ttlMs = DEFAULT_TTL_MS,
    private readonly maxEntries = MAX_CACHE_ENTRIES,
    private readonly now: () => number = Date.now,
  ) {}

  async scan(
    imageBytes: Buffer,
    imageBase64: string,
    mimeType: string,
    options: ScanOptions,
    provider: KhataScanProvider,
  ): Promise<{ scan: RawKhataScan; cached: boolean }> {
    this.pruneExpired();
    const imageHash = createHash('sha256').update(imageBytes).digest('hex');
    const namesHash = createHash('sha256').update(options.knownCustomerNames.join('|')).digest('hex').slice(0, 16);
    const key = `${imageHash}:${mimeType}:${options.languageHint ?? ''}:${namesHash}`;

    const existing = this.entries.get(key);
    if (existing && existing.expiresAt > this.now()) {
      const scan = await existing.promise;
      return { scan, cached: existing.resolved };
    }

    const entry: CacheEntry = {
      promise: Promise.resolve().then(() => provider.scan(imageBase64, mimeType, options)),
      expiresAt: this.now() + this.ttlMs,
      resolved: false,
    };
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      this.entries.delete(oldest);
    }

    entry.promise = entry.promise.then(
      (result) => {
        if (this.entries.get(key) === entry) {
          entry.resolved = true;
          entry.expiresAt = this.now() + this.ttlMs;
        }
        return result;
      },
      (error: unknown) => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
        throw error;
      },
    );

    const scan = await entry.promise;
    return { scan, cached: false };
  }

  private pruneExpired() {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }
}
