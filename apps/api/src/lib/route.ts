import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { ROUTES, type RouteDef } from '@udaan/shared';
import { guardsFor } from './auth';
import { getConfig } from './config';
import { AppError } from './errors';

type Infer<T> = T extends z.ZodTypeAny ? z.infer<T> : undefined;

export type RouteInput<R extends RouteDef> = {
  params: Infer<R['params']>;
  query: Infer<R['query']>;
  body: Infer<R['body']>;
  req: FastifyRequest;
  reply: FastifyReply;
};

/** Looks up a route in the shared table; fails at startup if the contract doesn't have it. */
export function contract(method: RouteDef['method'], path: string): RouteDef {
  const def = ROUTES.find((r) => r.method === method && r.path === path);
  if (!def) throw new Error(`Route ${method} ${path} is not in packages/shared/src/routes.ts`);
  return def;
}

/**
 * Registers a route from the shared contract: auth guards from `caller`, zod validation of
 * params/query/body, and the `{ ok, data, requestId }` envelope. Outside production the handler's
 * result is also checked against the response schema, so contract drift fails tests, not the app.
 * Idempotency-Key handling for `idempotent` routes is added in #4.
 */
export function route<R extends RouteDef>(
  app: FastifyInstance,
  def: R,
  handler: (input: RouteInput<R>) => Promise<Infer<R['response']>>,
  extra: { config?: Record<string, unknown> } = {},
) {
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
      const data = await handler(input);
      if (getConfig().NODE_ENV !== 'production') {
        const check = def.response.safeParse(data);
        if (!check.success) {
          req.log.error({ issues: check.error.issues, route: def.path }, 'response does not match contract');
          throw new AppError('INTERNAL', 'Response does not match the API contract');
        }
      }
      return { ok: true, data, requestId: req.id };
    },
  });
}
