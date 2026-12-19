import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { ROUTES, type RouteDef } from '@udaan/shared';
import { guardsFor } from './auth';
import { getConfig } from './config';
import type { Tx } from './db';
import { AppError } from './errors';
import { idempotentRoute } from './idempotency';
import { checkResponse } from './response-check';

type Infer<T> = T extends z.ZodTypeAny ? z.infer<T> : undefined;
type RouteTx<Idempotent extends boolean> = Idempotent extends true ? Tx : undefined;

export type RouteInput<R extends RouteDef> = {
  params: Infer<R['params']>;
  query: Infer<R['query']>;
  body: Infer<R['body']>;
  req: FastifyRequest;
  reply: FastifyReply;
};

/** Looks up a route in the shared table; fails at startup if the contract doesn't have it. */
export function contract(method: RouteDef['method'], path: string, idempotent: true): RouteDef & { idempotent: true };
export function contract(method: RouteDef['method'], path: string): RouteDef;
export function contract(method: RouteDef['method'], path: string, idempotent?: true): RouteDef {
  const def = ROUTES.find((r) => r.method === method && r.path === path);
  if (!def) throw new Error(`Route ${method} ${path} is not in packages/shared/src/routes.ts`);
  if (idempotent && !def.idempotent) throw new Error(`Route ${method} ${path} is not marked idempotent in the contract`);
  return def;
}

/**
 * Registers a route from the shared contract: auth guards from `caller`, zod validation of
 * params/query/body, and the `{ ok, data, requestId }` envelope. The handler's result is checked
 * against the response schema: outside production extra fields anywhere are an error (drift fails
 * tests), in production they are stripped before sending.
 * Idempotent handlers get a transaction as their second argument and must use it for all writes.
 * Resource authorization that must run on replays belongs in `extra.authorize`.
 */
export function route<R extends RouteDef>(
  app: FastifyInstance,
  def: R,
  handler: (input: RouteInput<R>, tx: RouteTx<R['idempotent']>) => Promise<Infer<R['response']>>,
  extra: {
    config?: Record<string, unknown>;
    authorize?: (input: RouteInput<R>) => Promise<void>;
  } = {},
) {
  if (def.idempotent && def.caller === 'public') {
    throw new Error(`Idempotent route ${def.method} ${def.path} must authenticate its caller`);
  }

  const execute = async (input: RouteInput<R>, tx: Tx | undefined) => {
    const result = checkResponse(def.response, await handler(input, tx as RouteTx<R['idempotent']>), getConfig().NODE_ENV !== 'production');
    if (!result.success) {
      input.req.log.error({ issueCodes: result.error.issues.map((issue) => issue.code), route: def.path }, 'response does not match contract');
      throw new AppError('INTERNAL', 'Response does not match the API contract');
    }
    return result.data;
  };
  const runIdempotent = idempotentRoute(async (input: RouteInput<R>, tx) => {
    input.reply.code(200);
    const body = await execute(input, tx);
    return { status: input.reply.statusCode, body };
  });

  app.route({
    method: def.method,
    url: def.path,
    config: extra.config,
    preHandler: guardsFor(def.caller),
    handler: async (req, reply) => {
      const input = {
        params: def.params ? def.params.parse(req.params) : undefined,
        query: def.query ? def.query.parse(req.query) : undefined,
        body: def.body ? def.body.parse(req.body) : undefined,
        req,
        reply,
      } as RouteInput<R>;
      await extra.authorize?.(input);
      if (def.idempotent) {
        const { status, body } = await runIdempotent(input);
        return reply.code(status).send({ ok: true, data: body, requestId: req.id });
      }
      return { ok: true, data: await execute(input, undefined), requestId: req.id };
    },
  });
}
