import { LedgerEntryType } from '@udaan/shared';

import type { VoiceExtraction } from '@udaan/shared';

export type KhataChoice = { merchantCustomerId: string; displayName: string; customerName: string; phoneLast4?: string };
export type Understanding = { merchantCustomerId: string | null; amountPaise: number | null; type: LedgerEntryType | null };

const RATE_LIMIT_COOLDOWN_MS = 60_000;
const MAX_AMOUNT_PAISE = 10_000_000;

/**
 * Groq LLM pass over the transcript. It reads Hinglish/Kannada phrasing, number words and
 * context ("Sharma wali Sunita", "4321 wali") that the rules cannot, and picks the khata.
 * Returns null on any failure so the caller falls back to the rule-based extractor.
 */
export class GroqVoiceUnderstanding {
  private readonly cooldownUntil = new Map<string, number>();
  /** Why the last call fell back to rules, for the server log. */
  lastFailure: string | null = null;

  constructor(
    private readonly apiKey: string,
    private readonly models: string[],
    private readonly timeoutMs = 6_000,
    private readonly request: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async understand(transcript: string, khatas: KhataChoice[]): Promise<Understanding | null> {
    const failures: string[] = [];
    for (const model of this.models) {
      if ((this.cooldownUntil.get(model) ?? 0) > this.now()) continue;
      try {
        const response = await this.request('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey.trim()}` },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_completion_tokens: 400,
            // gpt-oss reasons before answering; keep that short so the JSON fits and arrives fast.
            ...(model.startsWith('openai/') ? { reasoning_effort: 'low' } : {}),
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userPrompt(transcript, khatas) },
            ],
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!response.ok) failures.push(`${model}: HTTP ${response.status}`);
        if (response.status === 429 || response.status === 404 || response.status >= 500) {
          // Busy or retired model: skip it for a minute and try the next one.
          this.cooldownUntil.set(model, this.now() + RATE_LIMIT_COOLDOWN_MS);
          continue;
        }
        if (!response.ok) continue;
        const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
        // A reply that isn't valid JSON (Groq json_validate_failed, truncated output) moves on to the next model.
        const understood = parseUnderstanding(payload.choices?.[0]?.message?.content ?? '', khatas);
        if (understood) return understood;
        failures.push(`${model}: unreadable reply`);
      } catch (error) {
        failures.push(`${model}: ${error instanceof Error ? error.name : 'error'}`);
      }
    }
    this.lastFailure = failures.join('; ') || 'all models cooling down';
    return null;
  }
}

const SYSTEM_PROMPT = `You read one spoken note from an Indian kirana shopkeeper about their khata (credit book).
The note may be Hindi, Kannada, English or a mix, in any script, and may contain speech-recognition errors.
Return JSON only: {"customer": <number from the list or null>, "amountRupees": <number or null>, "type": "UDHAAR" | "REPAYMENT" | null}.
- UDHAAR: the shop gave goods on credit (udhaar, baaki, likh do, saal/ಸಾಲ). REPAYMENT: the customer paid back (wapas, jama, diya, paid, ಜಮಾ, ಕೊಟ್ಟರು).
- amountRupees: convert number words to digits ("teen sau chalis" = 340, "ಇನ್ನೂರು" = 200). Ignore phone digits used to identify a person.
- customer: pick the list entry the shopkeeper means. Names may be misheard or in another script. When several share a name, use any detail spoken (surname, nickname, relation, phone ending) to choose. If you cannot tell which one, return null. Never guess.`;

function userPrompt(transcript: string, khatas: KhataChoice[]): string {
  const list = khatas
    .map((k, i) => `${i + 1}. ${k.displayName} (name: ${k.customerName}${k.phoneLast4 ? `; phone ends ${k.phoneLast4}` : ''})`)
    .join('\n');
  return `Customers:\n${list}\n\nNote: "${transcript.slice(0, 500)}"`;
}

export function parseUnderstanding(text: string, khatas: KhataChoice[]): Understanding | null {
  let raw: { customer?: unknown; amountRupees?: unknown; type?: unknown };
  try {
    raw = JSON.parse(text.replace(/^```(?:json)?|```$/gu, '').trim());
  } catch {
    return null;
  }
  const index = typeof raw.customer === 'number' && Number.isInteger(raw.customer) ? raw.customer - 1 : -1;
  const rupees = typeof raw.amountRupees === 'number' ? raw.amountRupees : Number(raw.amountRupees);
  const paise = Number.isFinite(rupees) && rupees > 0 ? Math.round(rupees * 100) : null;
  return {
    merchantCustomerId: khatas[index]?.merchantCustomerId ?? null,
    amountPaise: paise !== null && paise <= MAX_AMOUNT_PAISE ? paise : null,
    type: raw.type === LedgerEntryType.UDHAAR || raw.type === LedgerEntryType.REPAYMENT ? raw.type : null,
  };
}

/** Rules stay the ground truth for amounts Gnani already wrote as digits; the LLM fills gaps and picks the khata. */
export function mergeUnderstanding(rules: VoiceExtraction, ai: Understanding | null, khatas: KhataChoice[]): VoiceExtraction {
  const [first, second] = rules.candidates;
  const sameName = !!first && !!second && first.score >= 0.8 && first.score - second.score <= 0.02;
  const ruleSure = first && first.score >= 0.9 && !sameName ? first.merchantCustomerId : null;
  const picked = khatas.find((k) => k.merchantCustomerId === ai?.merchantCustomerId);
  const candidates = picked
    ? [
        { merchantCustomerId: picked.merchantCustomerId, displayName: picked.displayName, score: 1, phoneLast4: picked.phoneLast4 },
        ...rules.candidates.filter((c) => c.merchantCustomerId !== picked.merchantCustomerId),
      ].slice(0, 5)
    : rules.candidates;
  const amountPaise = rules.amountPaise ?? ai?.amountPaise ?? null;
  const type = rules.type ?? ai?.type ?? null;
  const customerKnown = !!picked || !!rules.customerName;
  return {
    ...rules,
    candidates,
    amountPaise,
    type,
    confidence: Math.min(1, 0.2 + (amountPaise !== null ? 0.3 : 0) + (type !== null ? 0.25 : 0) + (customerKnown ? 0.2 : 0) + (picked || ruleSure ? 0.05 : 0)),
    suggestedCustomerId: picked?.merchantCustomerId ?? ruleSure,
    ambiguous: !picked && sameName,
    aiAssisted: !!ai,
  };
}
