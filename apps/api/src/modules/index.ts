import type { FastifyPluginAsync } from 'fastify';
import auth from './auth/routes';
import merchants from './merchants/routes';
import ledger from './ledger/routes';
import voice from './voice/routes';
import scan from './scan/routes';
import intelligence from './intelligence/routes';
import consent from './consent/routes';
import credit from './credit/routes';
import payments from './payments/routes';
import type { AuthModuleOptions } from './auth/routes';

/** Options passed to every module plugin (only test seams for now). */
export type ModuleOptions = AuthModuleOptions;

// One plugin per module, each owned by one developer (see .github/CODEOWNERS).
// Modules register full paths from the shared route table with `route(app, contract(...), handler)`,
// so they are mounted without a URL prefix.
export const modules: FastifyPluginAsync<ModuleOptions>[] = [auth, merchants, ledger, voice, scan, intelligence, consent, credit, payments];
