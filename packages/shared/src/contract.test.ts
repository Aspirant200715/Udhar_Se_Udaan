import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPENAPI_PATH, buildOpenApiYaml, normalizeEol } from '../scripts/openapi';
import { buildOpenApiDocument } from '../scripts/openapi';
import {
  API_BODY_LIMIT_BYTES, AckEntryBody, MAX_AUDIO_BASE64_CHARS, MAX_IMAGE_BASE64_CHARS, CreateCustomerBody, CreateLedgerEntryBody, CreatePaymentBody, GrantConsentBody, LedgerEntrySchema,
  OtpVerifyBody, PageQuery, ROUTES, RecordRepaymentBody, routeErrors,
} from './index';

const uuid = '3f1c2d9e-8b7a-4c6d-9e5f-1a2b3c4d5e6f';
const txn = 'txn_20261219_0001';

describe('request schemas', () => {
  it('accepts a valid udhaar draft', () => {
    expect(
      CreateLedgerEntryBody.safeParse({ merchantCustomerId: uuid, clientTxnId: txn, type: 'UDHAAR', amountPaise: 34000, source: 'VOICE' }).success,
    ).toBe(true);
  });

  it.each([
    ['negative', -100],
    ['zero', 0],
    ['float', 340.5],
    ['string', '34000'],
    ['over the cap', 1_000_000_001],
  ])('rejects %s amounts', (_label, amountPaise) => {
    expect(RecordRepaymentBody.safeParse({ merchantCustomerId: uuid, clientTxnId: txn, amountPaise, source: 'MANUAL' }).success).toBe(false);
    expect(CreatePaymentBody.safeParse({ merchantQr: 'upi://pay?pa=x@demo', amountPaise, clientTxnId: txn }).success).toBe(false);
  });

  it('requires direction on ADJUSTMENT and forbids it elsewhere', () => {
    const base = { merchantCustomerId: uuid, clientTxnId: txn, amountPaise: 1000, source: 'MANUAL' };
    expect(CreateLedgerEntryBody.safeParse({ ...base, type: 'ADJUSTMENT' }).success).toBe(false);
    expect(CreateLedgerEntryBody.safeParse({ ...base, type: 'ADJUSTMENT', direction: 'DECREASE' }).success).toBe(true);
    expect(CreateLedgerEntryBody.safeParse({ ...base, type: 'UDHAAR', direction: 'INCREASE' }).success).toBe(false);
  });

  it('does not let drafts claim to be repayments', () => {
    expect(
      CreateLedgerEntryBody.safeParse({ merchantCustomerId: uuid, clientTxnId: txn, type: 'REPAYMENT', amountPaise: 1000, source: 'MANUAL' }).success,
    ).toBe(false);
  });

  it('validates phone, OTP and client transaction IDs', () => {
    expect(OtpVerifyBody.safeParse({ phone: '+919900000002', otp: '123456' }).success).toBe(true);
    expect(OtpVerifyBody.safeParse({ phone: '9900000002', otp: '123456' }).success).toBe(false);
    expect(OtpVerifyBody.safeParse({ phone: '+919900000002', otp: '12345' }).success).toBe(false);
    expect(CreateCustomerBody.safeParse({ phone: '+915900000002', name: 'A', displayName: 'A' }).success).toBe(false);
    expect(RecordRepaymentBody.safeParse({ merchantCustomerId: uuid, clientTxnId: 'bad id!', amountPaise: 1, source: 'MANUAL' }).success).toBe(false);
  });

  it('needs a reason to dispute', () => {
    expect(AckEntryBody.safeParse({ ack: 'ACKNOWLEDGED' }).success).toBe(true);
    expect(AckEntryBody.safeParse({ ack: 'DISPUTED' }).success).toBe(false);
    expect(AckEntryBody.safeParse({ ack: 'DISPUTED', reason: 'I paid this already' }).success).toBe(true);
  });

  it('rejects duplicate or empty consent scopes', () => {
    expect(GrantConsentBody.safeParse({ purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY'], otp: '123456' }).success).toBe(true);
    expect(GrantConsentBody.safeParse({ purpose: 'LENDER_DATA_SHARE', scope: [], otp: '123456' }).success).toBe(false);
    expect(GrantConsentBody.safeParse({ purpose: 'LENDER_DATA_SHARE', scope: ['KHATA_SUMMARY', 'KHATA_SUMMARY'], otp: '123456' }).success).toBe(false);
  });

  it('coerces and bounds page queries', () => {
    expect(PageQuery.parse({ limit: '50' }).limit).toBe(50);
    expect(PageQuery.parse({}).limit).toBe(20);
    expect(PageQuery.safeParse({ limit: '500' }).success).toBe(false);
  });
});

describe('response schemas', () => {
  it('parses a ledger entry as the API will send it (nulls, not missing fields)', () => {
    const entry = {
      id: uuid, merchantCustomerId: uuid, clientTxnId: txn, type: 'UDHAAR', amountPaise: 34000, direction: null,
      status: 'CONFIRMED', customerAck: 'PENDING', source: 'VOICE', transcript: 'Sunita didi, 340 udhaar',
      reversesEntryId: null, createdAt: '2026-12-19T09:41:00.000Z', confirmedAt: '2026-12-19T09:41:05.000Z',
    };
    expect(LedgerEntrySchema.safeParse(entry).success).toBe(true);
    const { direction: _omitted, ...missing } = entry;
    expect(LedgerEntrySchema.safeParse(missing).success).toBe(false);
  });
});

describe('route table', () => {
  it('has unique method + path pairs', () => {
    const keys = ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('only marks POST routes idempotent, and every non-public route can be rejected for auth', () => {
    for (const r of ROUTES) {
      if (r.idempotent) expect(r.method, r.path).toBe('POST');
      if (r.caller !== 'public') expect(routeErrors(r), r.path).toEqual(expect.arrayContaining(['UNAUTHENTICATED', 'FORBIDDEN']));
    }
  });

  it('matches docs/API.md exactly, including idempotency marks', () => {
    const md = normalizeEol(readFileSync(resolve(__dirname, '../../../docs/API.md'), 'utf8'));
    const documented = [...md.matchAll(/^\| (GET|POST) `([^`]+)`( 🔑)? \|/gm)].map((m) => `${m[1]} ${m[2]}${m[3] ? ' key' : ''}`);
    const fromTable = ROUTES.map((r) => `${r.method} ${r.path}${r.idempotent ? ' key' : ''}`);
    expect([...documented].sort()).toEqual([...fromTable].sort());
  });
});

describe('voice upload size', () => {
  it('fails schema validation before the API body limit is reached', () => {
    const jsonOverhead = 1_000; // keys, mimeType, languageHint, quotes
    expect(MAX_AUDIO_BASE64_CHARS + jsonOverhead).toBeLessThan(API_BODY_LIMIT_BYTES);
    expect(MAX_IMAGE_BASE64_CHARS + jsonOverhead).toBeLessThan(API_BODY_LIMIT_BYTES);
  });
});

describe('docs/openapi.yaml', () => {
  it('marks every request body as required', () => {
    const doc = buildOpenApiDocument() as unknown as { paths: Record<string, Record<string, { requestBody?: { required?: boolean } }>> };
    const bodies = Object.values(doc.paths).flatMap((ops) => Object.values(ops)).filter((op) => op.requestBody);
    expect(bodies.length).toBe(ROUTES.filter((r) => r.body).length);
    for (const op of bodies) expect(op.requestBody?.required).toBe(true);
  });

  it('is up to date with the route table', () => {
    expect(normalizeEol(readFileSync(OPENAPI_PATH, 'utf8'))).toBe(buildOpenApiYaml());
  });

  it('ignores CRLF line endings from a Windows checkout', () => {
    expect(normalizeEol('a\r\nb\r\n')).toBe('a\nb\n');
  });
});
