// Generates docs/openapi.yaml from the ROUTES table in src/routes.ts.
//   npm run openapi -w packages/shared          write the file
//   npm run openapi:check -w packages/shared    fail if the committed file is out of date (CI)
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { stringify } from 'yaml';
import { z } from 'zod';
import * as S from '../src';

extendZodWithOpenApi(z); // only in this build script; app/API bundles never load it

export const OPENAPI_PATH = resolve(__dirname, '../../../docs/openapi.yaml');

const MODELS: Record<string, z.ZodTypeAny> = {
  User: S.UserSchema,
  Merchant: S.MerchantSchema,
  MerchantCustomer: S.MerchantCustomerSchema,
  LedgerEntry: S.LedgerEntrySchema,
  RepaymentAllocation: S.RepaymentAllocationSchema,
  VoiceExtraction: S.VoiceExtractionSchema,
  CreditAssessment: S.CreditAssessmentSchema,
  ConsentRecord: S.ConsentRecordSchema,
  LenderAssessment: S.LenderAssessmentSchema,
  KFS: S.KFSSchema,
  CreditOffer: S.CreditOfferSchema,
  PostpaidAccount: S.PostpaidAccountSchema,
  PostpaidRepayment: S.PostpaidRepaymentSchema,
  PaymentAttempt: S.PaymentAttemptSchema,
  MerchantSettlement: S.MerchantSettlementSchema,
  ApiError: S.ApiErrorSchema,
  ApiFailure: S.ApiFailureSchema,
};

const CALLER_TEXT: Record<S.Caller, string> = {
  public: 'Public.',
  merchant: 'Merchant JWT; only the caller\'s own merchant data.',
  customer: 'Customer JWT; only the caller\'s own data.',
  merchant_or_customer: 'Merchant or customer JWT; only records the caller is party to.',
  admin: 'ADMIN role only. Not exposed in the app.',
  internal: 'Internal simulation hook, ADMIN role only. Never called by the app.',
};

export const toOpenApiPath = (p: string) => p.replace(/:(\w+)/g, '{$1}');

const operationId = (r: S.RouteDef) =>
  r.method.toLowerCase() +
  r.path
    .replace(/^\/v1/, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => (seg.startsWith(':') ? 'By' + cap(seg.slice(1)) : cap(seg.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()))))
    .join('');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();
  for (const [name, schema] of Object.entries(MODELS)) {
    // Tag the original instance so every route that reuses it emits a $ref instead of inlining.
    // registry.register() alone only tags a copy. This mutation happens in this script process only.
    const def = schema._def as { openapi?: { _internal?: Record<string, unknown> } };
    def.openapi = { ...def.openapi, _internal: { ...def.openapi?._internal, refId: name } };
    registry.register(name, schema);
  }
  registry.registerComponent('securitySchemes', 'bearerAuth', { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' });

  for (const r of S.ROUTES) {
    const byStatus = new Map<number, S.ErrorCode[]>();
    for (const code of S.routeErrors(r)) {
      const status = S.ERROR_HTTP_STATUS[code];
      byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
    }
    const responses: Record<string, { description: string; content: { 'application/json': { schema: z.ZodTypeAny } } }> = {
      200: { description: 'Success', content: { 'application/json': { schema: S.apiSuccess(r.response) } } },
    };
    for (const [status, codes] of [...byStatus].sort((a, b) => a[0] - b[0])) {
      responses[status] = { description: codes.join(', '), content: { 'application/json': { schema: S.ApiFailureSchema } } };
    }

    const headers = r.idempotent
      ? z.object({
          [S.IDEMPOTENCY_HEADER]: z
            .string()
            .min(8)
            .max(128)
            .describe('Client-generated key; reuse it on every retry of this request'),
        })
      : undefined;

    registry.registerPath({
      method: r.method.toLowerCase() as 'get' | 'post',
      path: toOpenApiPath(r.path),
      operationId: operationId(r),
      summary: r.summary,
      description: `${r.access ?? CALLER_TEXT[r.caller]}${r.idempotent ? ' Requires `Idempotency-Key`.' : ''} Owner: @${r.owner}, issue #${r.issue}.`,
      tags: [r.path.split('/')[2] ?? 'misc'],
      security: r.caller === 'public' ? [] : [{ bearerAuth: [] }],
      request: {
        ...(r.params ? { params: r.params } : {}),
        ...(r.query ? { query: r.query } : {}),
        ...(headers ? { headers } : {}),
        ...(r.body ? { body: { required: true, content: { 'application/json': { schema: r.body } } } } : {}),
      },
      responses,
    });
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Udhaar se Udaan API',
      version: '1.0.0',
      description:
        'Generated from packages/shared/src/routes.ts. Do not edit by hand; run `npm run openapi -w packages/shared`.\n\n' +
        'All amounts are integer paise. Lending, KYC, UPI and settlement are simulated.',
    },
    servers: [{ url: 'http://localhost:4000' }],
  });
}

/** Git on Windows may check text files out with CRLF; compare content, not line endings. */
export const normalizeEol = (s: string) => s.replace(/\r\n/g, '\n');

export function buildOpenApiYaml(): string {
  return '# Generated file. Edit packages/shared/src/routes.ts and run `npm run openapi -w packages/shared`.\n' +
    stringify(buildOpenApiDocument(), { lineWidth: 0 });
}

if (require.main === module) {
  const yaml = buildOpenApiYaml();
  if (process.argv.includes('--check')) {
    const current = normalizeEol(readFileSync(OPENAPI_PATH, 'utf8'));
    if (current !== yaml) {
      console.error('docs/openapi.yaml is out of date. Run: npm run openapi -w packages/shared');
      process.exit(1);
    }
    console.log('docs/openapi.yaml is up to date');
  } else {
    writeFileSync(OPENAPI_PATH, yaml);
    console.log(`Wrote ${OPENAPI_PATH} (${S.ROUTES.length} routes)`);
  }
}
