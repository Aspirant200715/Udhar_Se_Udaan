import type { FastifyPluginAsync } from 'fastify';
import auth from './auth/routes';
import merchants from './merchants/routes';
import ledger from './ledger/routes';
import voice from './voice/routes';
import intelligence from './intelligence/routes';
import consent from './consent/routes';
import credit from './credit/routes';
import payments from './payments/routes';

// URL prefix -> module. Each module is owned by one developer (see .github/CODEOWNERS).
export const modules: Record<string, FastifyPluginAsync> = {
  '/v1/auth': auth,
  '/v1/merchants': merchants,
  '/v1/ledger': ledger,
  '/v1/voice': voice,
  '/v1/intelligence': intelligence,
  '/v1/consent': consent,
  '/v1/credit': credit,
  '/v1/payments': payments,
};
