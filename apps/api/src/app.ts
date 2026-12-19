import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { API_BODY_LIMIT_BYTES, ERROR_HTTP_STATUS, REQUEST_ID_HEADER } from '@udaan/shared';
import { getConfig } from './lib/config';
import { AppError } from './lib/errors';
import { prisma } from './lib/db';
import { startIdempotencyCleanup } from './lib/idempotency';
import { modules } from './modules';
import { createOtpStore, type AuthModuleOptions } from './modules/auth/routes';

export function errorLogFields(err: Error, isProduction: boolean) {
  const fields: { errorType: string; errorCode?: string; stack?: string } = {
    errorType: err.name,
    ...((err as Error & { code?: string }).code ? { errorCode: (err as Error & { code?: string }).code } : {}),
  };
  if (!isProduction && err.stack) fields.stack = err.stack;
  return fields;
}

export type BuildAppOptions = {
  /** Send logs here instead of stdout (tests capture them to check nothing sensitive is logged). */
  logStream?: NodeJS.WritableStream;
} & AuthModuleOptions;

export function buildApp(opts: BuildAppOptions = {}) {
  const cfg = getConfig();
  const app = Fastify({
    bodyLimit: API_BODY_LIMIT_BYTES,
    trustProxy: getConfig().TRUST_PROXY,
    genReqId: (req) => {
      const id = req.headers[REQUEST_ID_HEADER.toLowerCase()];
      return typeof id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : randomUUID();
    },
    logger: {
      level: cfg.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        ...['authorization', 'otp', 'token', 'phone'].flatMap((field) => [field, `*.${field}`, `*.*.${field}`]),
      ],
      serializers: {
        // Raw URLs can contain personal data in path/query values. Use the route template.
        req: (req) => ({ method: req.method, route: req.routeOptions?.url }),
      },
      ...(opts.logStream ? { stream: opts.logStream } : {}),
    },
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header(REQUEST_ID_HEADER, req.id);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ ok: false, error: { code: err.code, message: err.message, details: err.details }, requestId: req.id });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({ ok: false, error: { code: 'VALIDATION_FAILED', message: 'Invalid request', details: err.issues }, requestId: req.id });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      // Fastify's own client errors. Map them to a code whose documented status matches the one we send.
      const code = status === 413 ? 'PAYLOAD_TOO_LARGE' : status === 415 ? 'UNSUPPORTED_MEDIA_TYPE' : 'VALIDATION_FAILED';
      return reply
        .status(ERROR_HTTP_STATUS[code])
        .send({ ok: false, error: { code, message: (err as Error).message }, requestId: req.id });
    }
    req.log.error(errorLogFields(err as Error, cfg.NODE_ENV === 'production'), 'request failed');
    return reply.status(500).send({ ok: false, error: { code: 'INTERNAL', message: 'Something went wrong' }, requestId: req.id });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send({ ok: false, error: { code: 'NOT_FOUND', message: 'Route not found' }, requestId: req.id }),
  );

  // Opt-in per route via `config.rateLimit`. Runs in preHandler so the key can use the parsed body.
  app.register(rateLimit, {
    global: false,
    hook: 'preHandler',
    errorResponseBuilder: (_req, ctx) =>
      new AppError('RATE_LIMITED', `Too many attempts. Try again in ${Math.ceil(ctx.ttl / 1000)} seconds.`),
  });

  app.get('/health', async () => {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true };
  });

  let stopCleanup: (() => Promise<void>) | undefined;
  app.addHook('onReady', async () => {
    stopCleanup = startIdempotencyCleanup(() => app.log.error('idempotency cleanup failed'));
  });
  app.addHook('onClose', async () => {
    await stopCleanup?.();
  });

  const otpStore = opts.otpStore ?? createOtpStore();
  for (const plugin of modules) app.register(plugin, { otpStore });
  return app;
}
