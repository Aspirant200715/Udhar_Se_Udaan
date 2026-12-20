import type { FastifyPluginAsync } from 'fastify';
import { VoiceExtractionSchema } from '@udaan/shared';
import { authOf } from '../../lib/auth';
import { getConfig } from '../../lib/config';
import { prisma } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';
import { TranscriptionCache } from './cache';
import { GroqVoiceUnderstanding, mergeUnderstanding } from './understand';
import { LedgerVoiceExtractor } from './extractor';
import {
  MockSttProvider,
  GnaniSttProvider,
  NoSpeechError,
  SarvamSttProvider,
  type SttProvider,
  type SupportedLanguage,
} from './provider';

const LEDGER_TERMS = ['udhaar', 'उधार', 'वापस', 'जमा', 'ಸಾಲ', 'ಜಮಾ', 'rupaye', 'रुपये'];

const routes: FastifyPluginAsync = async (app) => {
  const config = getConfig();
  const provider: SttProvider = config.STT_PROVIDER === 'sarvam'
    ? new SarvamSttProvider(config.STT_API_KEY!, config.STT_TIMEOUT_MS)
    : config.STT_PROVIDER === 'gnani'
      ? new GnaniSttProvider(config.STT_API_KEY!, config.STT_TIMEOUT_MS)
      : new MockSttProvider();
  const transcriptionCache = new TranscriptionCache();
  const extractor = new LedgerVoiceExtractor();
  const understanding = config.GROQ_API_KEY
    ? new GroqVoiceUnderstanding(config.GROQ_API_KEY, config.GROQ_TEXT_MODELS.split(',').map((m) => m.trim()).filter(Boolean))
    : null;

  route(app, contract('POST', '/v1/voice/extract'), async ({ req, body }) => {
    const auth = authOf(req);
    if (!auth.merchantId) throw new AppError('FORBIDDEN', 'Merchant profile not found');

    const audio = decodeBase64(body.audioBase64);
    const languageHint = body.languageHint as SupportedLanguage | undefined;
    const rows = await prisma.merchantCustomer.findMany({
      where: { merchantId: auth.merchantId },
      select: {
        id: true,
        displayName: true,
        customer: { select: { name: true, phone: true } },
      },
    });
    // Single words from this shop's customer names plus ledger words. Whole names as phrases made Gnani
    // snap "Sunita didi" to another listed phrase ("Sunita bhabhi"); single words only fix spelling.
    const keyterms = [...new Set([...rows.flatMap((r) => `${r.displayName} ${r.customer.name}`.split(/\s+/u)).filter(Boolean), ...LEDGER_TERMS])];
    let transcription;
    try {
      transcription = await transcriptionCache.transcribe(audio, body.mimeType, languageHint, provider, keyterms);
    } catch (error) {
      if (error instanceof NoSpeechError) {
        throw new AppError('VALIDATION_FAILED', "We couldn't hear anything. Hold the button and speak clearly, or enter it by hand.");
      }
      req.log.warn({ errorType: error instanceof Error ? error.name : 'UnknownError' }, 'voice transcription unavailable');
      throw new AppError('VOICE_PROVIDER_UNAVAILABLE', 'Voice transcription is unavailable. Enter the transaction manually.');
    }


    const khatas = rows.map((row) => ({
      merchantCustomerId: row.id,
      displayName: row.displayName,
      customerName: row.customer.name,
      phoneLast4: row.customer.phone.slice(-4),
    }));
    const rules = extractor.extract(transcription.transcript, transcription.language, khatas);
    const ai = understanding ? await understanding.understand(transcription.transcript, khatas) : null;
    if (understanding && !ai) req.log.warn({ reason: understanding.lastFailure }, 'voice AI fell back to rules');
    const result = mergeUnderstanding(rules, ai, khatas);
    const parsed = VoiceExtractionSchema.safeParse(result);
    if (!parsed.success) {
      req.log.error({ issueCodes: parsed.error.issues.map((issue) => issue.code) }, 'voice extraction did not match contract');
      throw new AppError('INTERNAL', 'Voice extraction could not be safely interpreted');
    }
    return parsed.data;
  }, {
    config: {
      rateLimit: {
        max: config.VOICE_RATE_LIMIT_PER_MINUTE,
        timeWindow: '1 minute',
        keyGenerator: (req: { ip: string }) => `voice-ip:${req.ip}`,
      },
    },
  });
};

function decodeBase64(value: string): Buffer {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new AppError('VALIDATION_FAILED', 'audioBase64 must contain valid base64 audio data');
  }
  const audio = Buffer.from(value, 'base64');
  if (audio.length === 0) throw new AppError('VALIDATION_FAILED', 'Audio data is empty');
  return audio;
}

export default routes;
