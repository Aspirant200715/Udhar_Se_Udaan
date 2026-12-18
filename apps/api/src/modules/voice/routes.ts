import type { FastifyPluginAsync } from 'fastify';

// Owner: @Karthikeya63056 · Issue #7
// Audio -> transcript -> VoiceExtraction. Never writes CONFIRMED entries itself.
const routes: FastifyPluginAsync = async (_app) => {
  // TODO(#7): register routes listed in docs/API.md for this module.
};

export default routes;
