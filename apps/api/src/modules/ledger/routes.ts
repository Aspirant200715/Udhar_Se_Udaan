import type { FastifyPluginAsync } from 'fastify';

// Owner: @Karthikeya63056 · Issue #5
// Ledger entries: create (idempotent), confirm, reverse/adjust, customer ack/dispute, repayments (#6).
const routes: FastifyPluginAsync = async (_app) => {
  // TODO(#5): register routes listed in docs/API.md for this module.
};

export default routes;
