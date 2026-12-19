import type { FastifyPluginAsync } from 'fastify';

// Owner: @Karthikeya63056 · Issue #5
// Ledger entries: create (idempotent), confirm, reverse/adjust, customer ack/dispute, repayments (#6).
const routes: FastifyPluginAsync = async (_app) => {
  // TODO(#5): register this module's routes with route(app, contract(method, path), handler) from lib/route.ts.
};

export default routes;
