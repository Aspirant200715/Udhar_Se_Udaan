export type SupportedLanguage = 'hi-IN' | 'kn-IN' | 'en-IN';

export type Transcription = {
  transcript: string;
  language: SupportedLanguage | null;
};

export interface SttProvider {
  transcribe(
    audio: Buffer,
    mimeType: string,
    languageHint?: SupportedLanguage,
    /** Words to listen for, e.g. this shop's customer names. Providers without biasing ignore it. */
    keyterms?: string[],
  ): Promise<Transcription>;
}

export class SttProviderError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SttProviderError';
  }
}

/** The provider answered but heard no speech (silence, or the phone too far away). */
export class NoSpeechError extends SttProviderError {
  constructor() {
    super('Speech provider returned no transcript');
    this.name = 'NoSpeechError';
  }
}

export function detectLanguage(text: string): SupportedLanguage {
  if (/[\u0c80-\u0cff]/u.test(text)) return 'kn-IN';
  if (/[\u0900-\u097f]/u.test(text)) return 'hi-IN';
  return 'en-IN';
}

/** Offline deterministic provider. UTF-8 audio payloads are treated as fixture transcripts. */
export class MockSttProvider implements SttProvider {
  async transcribe(audio: Buffer, _mimeType: string, languageHint?: SupportedLanguage): Promise<Transcription> {
    let decoded = '';
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(audio).trim();
    } catch {
      // Opaque audio gets the stable offline-demo sample below.
    }
    const transcript = decoded && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(decoded)
      ? decoded
      : 'Sunita didi, ₹340 udhaar';
    return { transcript, language: languageHint ?? detectLanguage(transcript) };
  }
}

type SarvamResponse = {
  transcript?: unknown;
  language_code?: unknown;
};

export class SarvamSttProvider implements SttProvider {
  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 15_000,
    private readonly request: typeof fetch = fetch,
  ) {}

  async transcribe(audio: Buffer, mimeType: string, languageHint?: SupportedLanguage): Promise<Transcription> {
    const form = new FormData();
    form.set('file', new Blob([Uint8Array.from(audio)], { type: mimeType }), audioFileName(mimeType));
    form.set('model', 'saaras:v4');
    form.set('mode', 'transcribe');
    if (languageHint) form.set('language_code', languageHint);

    let response: Response;
    try {
      response = await this.request('https://api.sarvam.ai/speech-to-text', {
        method: 'POST',
        headers: { 'api-subscription-key': this.apiKey },
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new SttProviderError('Speech transcription request failed', { cause: error });
    }
    if (!response.ok) throw new SttProviderError(`Speech provider returned HTTP ${response.status}`);

    let result: SarvamResponse;
    try {
      result = await response.json() as SarvamResponse;
    } catch (error) {
      throw new SttProviderError('Speech provider returned an invalid response', { cause: error });
    }
    if (typeof result.transcript !== 'string') throw new SttProviderError('Speech provider returned an invalid response');
    if (!result.transcript.trim()) throw new NoSpeechError();
    const language = supportedLanguage(result.language_code);
    return { transcript: result.transcript.trim(), language: language ?? languageHint ?? null };
  }
}

type GnaniResponse = {
  success?: unknown;
  transcript?: unknown;
  detected_language_code?: unknown;
};

/**
 * Gnani Vachana STT (Prisma v3.0), REST, clips up to 30 s. `format=transcribe` writes numbers and
 * money as digits ("₹340"), which the ledger extractor needs. With a language hint we also allow
 * en-IN, since shopkeepers mix English into Hindi and Kannada; without one, Gnani detects it.
 */
export class GnaniSttProvider implements SttProvider {
  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 15_000,
    private readonly request: typeof fetch = fetch,
  ) {}

  async transcribe(audio: Buffer, mimeType: string, languageHint?: SupportedLanguage, keyterms: string[] = []): Promise<Transcription> {
    const form = new FormData();
    // Biases recognition toward this shop's customer names, which are otherwise often misheard.
    if (keyterms.length) form.set('keyterms', JSON.stringify(keyterms.slice(0, 200)));
    // Gnani detects the format from the file extension; mp4 audio from phones is an m4a container.
    form.set('audio_file', new Blob([Uint8Array.from(audio)], { type: mimeType }), gnaniFileName(mimeType));
    form.set('model', 'prisma-v3.0');
    form.set('format', 'transcribe');
    form.set('language_code', !languageHint ? 'indic-auto' : languageHint === 'en-IN' ? 'en-IN' : `${languageHint},en-IN`);

    let response: Response;
    try {
      response = await this.request('https://api.vachana.ai/stt/v3', {
        method: 'POST',
        headers: { 'X-API-Key-ID': this.apiKey },
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new SttProviderError('Speech transcription request failed', { cause: error });
    }
    if (!response.ok) throw new SttProviderError(`Speech provider returned HTTP ${response.status}`);

    let result: GnaniResponse;
    try {
      result = await response.json() as GnaniResponse;
    } catch (error) {
      throw new SttProviderError('Speech provider returned an invalid response', { cause: error });
    }
    if (result.success !== true || typeof result.transcript !== 'string') {
      throw new SttProviderError('Speech provider returned an invalid response');
    }
    if (!result.transcript.trim()) throw new NoSpeechError();
    const transcript = result.transcript.trim();
    const language = supportedLanguage(result.detected_language_code) ?? languageHint ?? detectLanguage(transcript);
    return { transcript, language };
  }
}

function gnaniFileName(mimeType: string): string {
  switch (mimeType) {
    case 'audio/wav': return 'audio.wav';
    case 'audio/aac': return 'audio.aac';
    case 'audio/webm': return 'audio.webm'; // not in Gnani's list: it answers 400, shown as voice unavailable
    default: return 'audio.m4a'; // audio/m4a and audio/mp4
  }
}

function supportedLanguage(value: unknown): SupportedLanguage | null {
  return value === 'hi-IN' || value === 'kn-IN' || value === 'en-IN' ? value : null;
}

function audioFileName(mimeType: string): string {
  switch (mimeType) {
    case 'audio/m4a': return 'audio.m4a';
    case 'audio/mp4': return 'audio.mp4';
    case 'audio/aac': return 'audio.aac';
    case 'audio/wav': return 'audio.wav';
    case 'audio/webm': return 'audio.webm';
    default: return 'audio.bin';
  }
}
