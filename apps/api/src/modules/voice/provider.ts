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
  ): Promise<Transcription>;
}

export class SttProviderError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SttProviderError';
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
    if (typeof result.transcript !== 'string' || !result.transcript.trim()) {
      throw new SttProviderError('Speech provider returned no transcript');
    }
    const language = supportedLanguage(result.language_code);
    return { transcript: result.transcript.trim(), language: language ?? languageHint ?? null };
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
