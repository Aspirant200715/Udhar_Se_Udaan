import { LedgerEntryType, toPaise } from '@udaan/shared';
import type { SupportedLanguage } from '../voice/provider';

export type RawScannedEntry = {
  rawText: string;
  customerName: string | null;
  amountPaise: number | null;
  type: typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT | null;
  note: string | null;
  confidence: number;
};

export type RawKhataScan = {
  entries: RawScannedEntry[];
  model: string;
  warnings: string[];
};

export type ScanOptions = {
  languageHint?: SupportedLanguage;
  knownCustomerNames: string[];
};

export interface KhataScanProvider {
  scan(imageBase64: string, mimeType: string, options: ScanOptions): Promise<RawKhataScan>;
}

export class KhataScanProviderError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KhataScanProviderError';
  }
}

export class KhataScanRateLimitedError extends KhataScanProviderError {
  constructor(public readonly retryAfterSeconds: number, message?: string) {
    super(message ?? `AI scanner is busy. Please try again in ${retryAfterSeconds} seconds.`);
    this.name = 'KhataScanRateLimitedError';
  }
}

export const DEFAULT_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
];

export const DEFAULT_GROQ_VISION_MODELS = ['qwen/qwen3.8-27b'];

const MAX_EXTRACTED_ENTRIES = 25;
const DEFAULT_429_COOLDOWN_SECONDS = 60;
const DEFAULT_503_COOLDOWN_SECONDS = 30;
const NOT_FOUND_COOLDOWN_SECONDS = 3_600;

/**
 * Offline/demo provider used in tests or when GEMINI_API_KEY is not configured.
 * Never calls any external service.
 */
export class MockKhataScanner implements KhataScanProvider {
  constructor(private readonly reason = 'Demo mode (GEMINI_API_KEY not configured on server).') {}

  async scan(_imageBase64: string, _mimeType: string, options: ScanOptions): Promise<RawKhataScan> {
    const first = options.knownCustomerNames[0] ?? 'Sunita didi';
    const second = options.knownCustomerNames[1] ?? 'Ramesh';
    return {
      model: 'mock-khata-v1',
      warnings: [this.reason],
      entries: [
        {
          rawText: `${first} - ₹340 udhaar (2kg atta, oil)`,
          customerName: first,
          amountPaise: 34_000,
          type: LedgerEntryType.UDHAAR,
          note: '2kg atta, oil',
          confidence: 0.92,
        },
        {
          rawText: `${second} - ₹200 jama`,
          customerName: second,
          amountPaise: 20_000,
          type: LedgerEntryType.REPAYMENT,
          note: 'Cash repaid',
          confidence: 0.88,
        },
      ],
    };
  }
}

type GeminiApiResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
};

type GeminiParsedPayload = {
  entries?: Array<{
    rawText?: unknown;
    customerName?: unknown;
    amountRupees?: unknown;
    type?: unknown;
    note?: unknown;
    confidence?: unknown;
  }>;
  warnings?: unknown;
};

/**
 * Gemini Vision paper-khata extractor with automatic multi-model fallback and per-model cooldowns.
 * When the primary free-tier model returns HTTP 429 or 503, it immediately tries the next model
 * in the chain instead of failing the merchant's scan.
 */
export class GeminiKhataScanner implements KhataScanProvider {
  private readonly models: string[];
  private readonly cooldownUntil = new Map<string, { until: number; isRateLimit: boolean }>();

  constructor(
    private readonly apiKey: string,
    models: string[] = DEFAULT_GEMINI_MODELS,
    private readonly timeoutMs = 25_000,
    private readonly request: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    const cleaned = models.map((m) => m.trim()).filter(Boolean);
    this.models = cleaned.length ? cleaned : DEFAULT_GEMINI_MODELS;
  }

  async scan(imageBase64: string, mimeType: string, options: ScanOptions): Promise<RawKhataScan> {
    const now = this.now();
    const warnings: string[] = [];
    let sawRateLimit = false;
    let minRetrySeconds = DEFAULT_429_COOLDOWN_SECONDS;
    let lastError: unknown;

    for (let i = 0; i < this.models.length; i += 1) {
      const model = this.models[i]!;
      const blocked = this.cooldownUntil.get(model);
      if (blocked && blocked.until > now) {
        if (blocked.isRateLimit) {
          sawRateLimit = true;
          minRetrySeconds = Math.min(minRetrySeconds, Math.max(1, Math.ceil((blocked.until - now) / 1000)));
        }
        continue;
      }

      try {
        const result = await this.callModel(model, imageBase64, mimeType, options);
        if (i > 0) {
          warnings.push(`Primary Gemini model was busy; scanned with fallback (${model}).`);
        }
        return {
          entries: result.entries,
          model,
          warnings: [...warnings, ...result.warnings],
        };
      } catch (error) {
        lastError = error;
        if (error instanceof ModelCooldownError) {
          this.cooldownUntil.set(model, { until: this.now() + error.cooldownSeconds * 1000, isRateLimit: error.isRateLimit });
          if (error.isRateLimit) {
            sawRateLimit = true;
            minRetrySeconds = Math.min(minRetrySeconds, error.cooldownSeconds);
          }
          continue;
        }
        throw error;
      }
    }

    if (sawRateLimit) {
      throw new KhataScanRateLimitedError(
        minRetrySeconds,
        `Gemini AI hit its rate limit. Try again in about ${minRetrySeconds} seconds, or enter transactions manually.`,
      );
    }
    throw new KhataScanProviderError('Paper khata scanner is temporarily unavailable.', { cause: lastError });
  }

  private async callModel(
    model: string,
    imageBase64: string,
    mimeType: string,
    options: ScanOptions,
  ): Promise<{ entries: RawScannedEntry[]; warnings: string[] }> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey.trim())}`;
    const body = {
      contents: [
        {
          role: 'user',
          parts: [
            { text: buildPrompt(options) },
            { inlineData: { mimeType, data: imageBase64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json',
      },
    };

    let response: Response;
    try {
      response = await this.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new KhataScanProviderError('Gemini vision request failed', { cause: error });
    }

    if (response.status === 429) {
      const retry = parseRetryAfter(response.headers.get('retry-after')) ?? DEFAULT_429_COOLDOWN_SECONDS;
      throw new ModelCooldownError(retry, true, `Gemini model ${model} returned HTTP 429`);
    }
    if (response.status === 503 || response.status === 502 || response.status === 504) {
      const retry = parseRetryAfter(response.headers.get('retry-after')) ?? DEFAULT_503_COOLDOWN_SECONDS;
      throw new ModelCooldownError(retry, true, `Gemini model ${model} returned HTTP ${response.status}`);
    }
    if (response.status === 404) {
      throw new ModelCooldownError(NOT_FOUND_COOLDOWN_SECONDS, false, `Gemini model ${model} not found`);
    }
    if (!response.ok) {
      let detail = '';
      try {
        const errBody = (await response.json()) as GeminiApiResponse;
        if (errBody.error?.message) detail = `: ${errBody.error.message.slice(0, 160)}`;
      } catch {
        // ignore non-JSON error body
      }
      throw new KhataScanProviderError(`Gemini vision (${model}) returned HTTP ${response.status}${detail}`);
    }

    let payload: GeminiApiResponse;
    try {
      payload = (await response.json()) as GeminiApiResponse;
    } catch (error) {
      throw new KhataScanProviderError('Gemini vision returned invalid JSON', { cause: error });
    }

    const text = payload.candidates?.[0]?.content?.parts
      ?.map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    if (!text) {
      throw new KhataScanProviderError('Gemini vision returned an empty response');
    }

    return parseGeminiJson(text);
  }
}

class ModelCooldownError extends Error {
  constructor(
    public readonly cooldownSeconds: number,
    public readonly isRateLimit: boolean,
    message: string,
  ) {
    super(message);
    this.name = 'ModelCooldownError';
  }
}

type GroqApiResponse = {
  choices?: Array<{
    message?: { content?: string };
  }>;
  error?: { message?: string };
};

/**
 * Groq Vision paper-khata extractor (Llama 4 Scout / Maverick) with multi-model fallback.
 * Uses Groq's OpenAI-compatible chat completions endpoint; no extra SDK needed.
 */
export class GroqKhataScanner implements KhataScanProvider {
  private readonly models: string[];
  private readonly cooldownUntil = new Map<string, { until: number; isRateLimit: boolean }>();

  constructor(
    private readonly apiKey: string,
    models: string[] = DEFAULT_GROQ_VISION_MODELS,
    private readonly timeoutMs = 25_000,
    private readonly request: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    const cleaned = models.map((m) => m.trim()).filter(Boolean);
    this.models = cleaned.length ? cleaned : DEFAULT_GROQ_VISION_MODELS;
  }

  async scan(imageBase64: string, mimeType: string, options: ScanOptions): Promise<RawKhataScan> {
    const now = this.now();
    const warnings: string[] = [];
    let sawRateLimit = false;
    let minRetrySeconds = DEFAULT_429_COOLDOWN_SECONDS;
    let lastError: unknown;

    for (let i = 0; i < this.models.length; i += 1) {
      const model = this.models[i]!;
      const blocked = this.cooldownUntil.get(model);
      if (blocked && blocked.until > now) {
        if (blocked.isRateLimit) {
          sawRateLimit = true;
          minRetrySeconds = Math.min(minRetrySeconds, Math.max(1, Math.ceil((blocked.until - now) / 1000)));
        }
        continue;
      }

      try {
        const result = await this.callModel(model, imageBase64, mimeType, options);
        if (i > 0) warnings.push(`Primary Groq model was busy; scanned with fallback (${model}).`);
        return {
          entries: result.entries,
          model: `groq:${model}`,
          warnings: [...warnings, ...result.warnings],
        };
      } catch (error) {
        lastError = error;
        if (error instanceof ModelCooldownError) {
          this.cooldownUntil.set(model, { until: this.now() + error.cooldownSeconds * 1000, isRateLimit: error.isRateLimit });
          if (error.isRateLimit) {
            sawRateLimit = true;
            minRetrySeconds = Math.min(minRetrySeconds, error.cooldownSeconds);
          }
          continue;
        }
        throw error;
      }
    }

    if (sawRateLimit) {
      throw new KhataScanRateLimitedError(
        minRetrySeconds,
        `AI scanner hit its rate limit. Try again in about ${minRetrySeconds} seconds, or enter transactions manually.`,
      );
    }
    throw new KhataScanProviderError('Groq vision scanner is temporarily unavailable.', { cause: lastError });
  }

  private async callModel(
    model: string,
    imageBase64: string,
    mimeType: string,
    options: ScanOptions,
  ): Promise<{ entries: RawScannedEntry[]; warnings: string[] }> {
    const body = {
      model,
      temperature: 0.1,
      max_completion_tokens: 2048,
      // Qwen reasons by default; instruct mode is faster and keeps <think> text out of the JSON.
      ...(model.startsWith('qwen/') ? { reasoning_effort: 'none', response_format: { type: 'json_object' } } : {}),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: buildPrompt(options) },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
          ],
        },
      ],
    };

    let response: Response;
    try {
      response = await this.request('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey.trim()}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new KhataScanProviderError('Groq vision request failed', { cause: error });
    }

    if (response.status === 429) {
      const retry = parseRetryAfter(response.headers.get('retry-after')) ?? DEFAULT_429_COOLDOWN_SECONDS;
      throw new ModelCooldownError(retry, true, `Groq model ${model} returned HTTP 429`);
    }
    if (response.status === 503 || response.status === 502 || response.status === 504) {
      const retry = parseRetryAfter(response.headers.get('retry-after')) ?? DEFAULT_503_COOLDOWN_SECONDS;
      throw new ModelCooldownError(retry, true, `Groq model ${model} returned HTTP ${response.status}`);
    }
    if (response.status === 404) {
      throw new ModelCooldownError(NOT_FOUND_COOLDOWN_SECONDS, false, `Groq model ${model} not found`);
    }
    if (!response.ok) {
      let detail = '';
      try {
        const errBody = (await response.json()) as GroqApiResponse;
        if (errBody.error?.message) detail = `: ${errBody.error.message.slice(0, 160)}`;
      } catch {
        // ignore non-JSON error body
      }
      throw new KhataScanProviderError(`Groq vision (${model}) returned HTTP ${response.status}${detail}`);
    }

    let payload: GroqApiResponse;
    try {
      payload = (await response.json()) as GroqApiResponse;
    } catch (error) {
      throw new KhataScanProviderError('Groq vision returned invalid JSON', { cause: error });
    }

    const text = payload.choices?.[0]?.message?.content?.trim();
    if (!text) throw new KhataScanProviderError('Groq vision returned an empty response');
    return parseGeminiJson(text);
  }
}

/**
 * Tries multiple providers in order (e.g. Gemini → Groq). If the primary provider hits its rate limit
 * or fails, the next provider handles the scan seamlessly in the same request.
 */
export class FallbackKhataScanner implements KhataScanProvider {
  constructor(private readonly providers: Array<{ name: string; provider: KhataScanProvider }>) {}

  async scan(imageBase64: string, mimeType: string, options: ScanOptions): Promise<RawKhataScan> {
    let lastError: unknown;
    for (let i = 0; i < this.providers.length; i += 1) {
      const { provider } = this.providers[i]!;
      try {
        const result = await provider.scan(imageBase64, mimeType, options);
        if (i > 0) {
          return {
            ...result,
            warnings: [`Primary AI provider was busy; scanned with ${this.providers[i]!.name}.`, ...result.warnings],
          };
        }
        return result;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new KhataScanProviderError('All khata scan providers failed');
  }
}

function buildPrompt(options: ScanOptions): string {
  const hint = options.languageHint ? `Expected language hint: ${options.languageHint}.` : 'Text may be in English, Hindi (Devanagari), Hinglish, or Kannada.';
  const names = options.knownCustomerNames.slice(0, 60);
  const roster = names.length
    ? `Known customers in this shop's khata (use exact spelling when a handwritten name matches): ${names.join(', ')}.`
    : 'No existing customer list was provided.';
  return [
    'You are reading a photo of a handwritten Indian kirana shop paper khata (credit notebook).',
    hint,
    roster,
    'Extract each distinct ledger transaction row visible on the page (at most 25 rows).',
    'Rules:',
    '- rawText: short transcription of that handwritten line.',
    '- customerName: customer name as written (or matched to a known customer name), null if unreadable.',
    '- amountRupees: positive number in Indian rupees (e.g. 340 or 125.5), null if missing/unreadable.',
    '- type: "REPAYMENT" if words like jama/paid/wapas/received/credit-cleared/ಜಮಾ/ವಾಪಸ್/जमा/वापस appear, "UDHAAR" if udhaar/due/baaki/taken/ಸಾಲ/ಬಾಕಿ/उधार or a regular grocery tab entry, null if unclear.',
    '- note: optional short item list or remark (e.g. "2kg atta, oil"), null if none.',
    '- confidence: 0.0 to 1.0 reflecting handwriting legibility and certainty.',
    '- If the photo is not a khata or no entries are readable, return an empty entries array and add a brief message to warnings.',
    'Return ONLY valid JSON matching this exact shape:',
    '{"entries":[{"rawText":"string","customerName":"string or null","amountRupees":123.45,"type":"UDHAAR or REPAYMENT or null","note":"string or null","confidence":0.9}],"warnings":[]}',
  ].join('\n');
}

export function parseGeminiJson(rawText: string): { entries: RawScannedEntry[]; warnings: string[] } {
  let stripped = rawText
    .replace(/<think>[\s\S]*?<\/think>/gu, '')
    .replace(/^```(?:json)?\s*/iu, '')
    .replace(/\s*```$/iu, '')
    .trim();
  if (!stripped.startsWith('{')) {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start !== -1 && end > start) stripped = stripped.slice(start, end + 1);
  }
  let parsed: GeminiParsedPayload;
  try {
    parsed = JSON.parse(stripped) as GeminiParsedPayload;
  } catch (error) {
    throw new KhataScanProviderError('Could not parse structured JSON from Gemini', { cause: error });
  }
  const rawEntries = Array.isArray(parsed.entries) ? parsed.entries.slice(0, MAX_EXTRACTED_ENTRIES) : [];
  const entries: RawScannedEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const rawLine = typeof item.rawText === 'string' ? item.rawText.trim().slice(0, 300) : '';
    const customerName = typeof item.customerName === 'string' && item.customerName.trim()
      ? item.customerName.trim().slice(0, 80)
      : null;
    const amountPaise = parseRupeesValue(item.amountRupees);
    const type = item.type === LedgerEntryType.UDHAAR || item.type === LedgerEntryType.REPAYMENT
      ? item.type
      : null;
    const note = typeof item.note === 'string' && item.note.trim()
      ? item.note.trim().slice(0, 120)
      : null;
    const confidence = typeof item.confidence === 'number' && Number.isFinite(item.confidence)
      ? Math.round(Math.max(0, Math.min(1, item.confidence)) * 100) / 100
      : 0.5;
    if (!rawLine && !customerName && amountPaise === null) continue;
    entries.push({
      rawText: rawLine || [customerName, amountPaise ? `₹${amountPaise / 100}` : null].filter(Boolean).join(' '),
      customerName,
      amountPaise,
      type,
      note,
      confidence,
    });
  }
  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0).map((w) => w.trim().slice(0, 200))
    : [];
  return { entries, warnings };
}

function parseRupeesValue(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    try {
      return toPaise(value.toFixed(2));
    } catch {
      return null;
    }
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[₹,\s]/gu, '');
    if (!cleaned) return null;
    try {
      return toPaise(cleaned);
    } catch {
      return null;
    }
  }
  return null;
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(300, Math.ceil(seconds));
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) {
    const delta = Math.ceil((dateMs - Date.now()) / 1000);
    if (delta > 0) return Math.min(300, delta);
  }
  return null;
}
