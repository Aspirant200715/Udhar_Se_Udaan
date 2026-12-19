import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { API_BODY_LIMIT_BYTES, REQUEST_ID_HEADER } from '@udaan/shared';
import { AppError } from './lib/errors';
import { prisma } from './lib/db';
import { modules } from './modules';

export function buildApp() {
  const app = Fastify({
    bodyLimit: API_BODY_LIMIT_BYTES,
    genReqId: (req) => (req.headers[REQUEST_ID_HEADER.toLowerCase()] as string) || randomUUID(),
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      redact: ['req.headers.authorization', '*.otp', '*.token', '*.phone'],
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
    req.log.error(err);
    return reply.status(500).send({ ok: false, error: { code: 'INTERNAL', message: 'Something went wrong' }, requestId: req.id });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send({ ok: false, error: { code: 'NOT_FOUND', message: 'Route not found' }, requestId: req.id }),
  );

  app.get('/health', async () => {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true };
  });

  for (const [prefix, plugin] of Object.entries(modules)) app.register(plugin, { prefix });
  return app;
}
