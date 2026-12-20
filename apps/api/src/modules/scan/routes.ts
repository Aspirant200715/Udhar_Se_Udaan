import type { FastifyPluginAsync } from 'fastify';
import { KhataScanResultSchema } from '@udaan/shared';
import { authOf } from '../../lib/auth';
import { getConfig } from '../../lib/config';
import { prisma } from '../../lib/db';
import { AppError } from '../../lib/errors';
import { contract, route } from '../../lib/route';
import { matchCandidates } from '../voice/extractor';
import type { SupportedLanguage } from '../voice/provider';
import { KhataScanCache } from './cache';
import {
  GeminiKhataScanner,
  KhataScanRateLimitedError,
  MockKhataScanner,
  type KhataScanProvider,
} from './provider';

const routes: FastifyPluginAsync = async (app) => {
  const config = getConfig();
  const provider = createScanner(config);
  const scanCache = new KhataScanCache();

  route(app, contract('POST', '/v1/scan/khata'), async ({ req, body }) => {
    const auth = authOf(req);
    if (!auth.merchantId) throw new AppError('FORBIDDEN', 'Merchant profile not found');

    const imageBytes = decodeBase64(body.imageBase64);
    const languageHint = body.languageHint as SupportedLanguage | undefined;

    const rows = await prisma.merchantCustomer.findMany({
      where: { merchantId: auth.merchantId },
      select: {
        id: true,
        displayName: true,
        customer: { select: { name: true } },
      },
    });
    const khatas = rows.map((row) => ({
      merchantCustomerId: row.id,
      displayName: row.displayName,
      customerName: row.customer.name,
    }));
    const knownCustomerNames = [...new Set(rows.map((r) => r.displayName))];

    let scanned;
    try {
      scanned = await scanCache.scan(
        imageBytes,
        body.imageBase64,
        body.mimeType,
        { languageHint, knownCustomerNames },
        provider,
      );
    } catch (error) {
      if (error instanceof KhataScanRateLimitedError) {
        req.log.warn({ retryAfterSeconds: error.retryAfterSeconds }, 'khata scan rate limited by upstream');
        throw new AppError('RATE_LIMITED', error.message);
      }
      req.log.warn(
        { errorType: error instanceof Error ? error.name : 'UnknownError', detail: error instanceof Error ? error.message : 'unknown' },
        'khata scan unavailable',
      );
      throw new AppError('KHATA_SCAN_UNAVAILABLE', 'Paper khata scanner is unavailable right now. Please try again or enter transactions manually.');
    }

    const result = {
      entries: scanned.scan.entries.map((entry) => ({
        rawText: entry.rawText,
        customerName: entry.customerName,
        candidates: entry.customerName ? matchCandidates(entry.customerName, khatas) : [],
        amountPaise: entry.amountPaise,
        type: entry.type,
        note: entry.note,
        confidence: entry.confidence,
      })),
      model: scanned.scan.model,
      cached: scanned.cached,
      warnings: scanned.scan.warnings,
    };

    const parsed = KhataScanResultSchema.safeParse(result);
    if (!parsed.success) {
      req.log.error({ issueCodes: parsed.error.issues.map((i) => i.code) }, 'khata scan result did not match contract');
      throw new AppError('INTERNAL', 'Paper khata scan could not be safely interpreted');
    }
    return parsed.data;
  }, {
    config: {
      rateLimit: {
        max: config.KHATA_SCAN_RATE_LIMIT_PER_MINUTE,
        timeWindow: '1 minute',
        keyGenerator: (req: { ip: string }) => `scan-ip:${req.ip}`,
      },
    },
  });
};

function createScanner(config: ReturnType<typeof getConfig>): KhataScanProvider {
  if (config.KHATA_SCAN_PROVIDER === 'mock') {
    return new MockKhataScanner('Running in mock scan mode.');
  }
  if (config.GEMINI_API_KEY) {
    const models = config.GEMINI_MODELS.split(',').map((m) => m.trim()).filter(Boolean);
    return new GeminiKhataScanner(config.GEMINI_API_KEY, models, config.KHATA_SCAN_TIMEOUT_MS);
  }
  return new MockKhataScanner('GEMINI_API_KEY is not configured on the server; showing sample khata entries.');
}

function decodeBase64(value: string): Buffer {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new AppError('VALIDATION_FAILED', 'imageBase64 must contain valid base64 image data');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length === 0) throw new AppError('VALIDATION_FAILED', 'Image data is empty');
  return bytes;
}

export default routes;
