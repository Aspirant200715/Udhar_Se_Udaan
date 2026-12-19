import type { FastifyPluginAsync } from 'fastify';

// Owner: @Karthikeya63056 · Issue #7
// Audio -> transcript -> VoiceExtraction. Never writes CONFIRMED entries itself.
const routes: FastifyPluginAsync = async (_app) => {
  // TODO(#7): register this module's routes with route(app, contract(method, path), handler) from lib/route.ts.
};

export default routes;
