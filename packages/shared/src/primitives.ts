import { z } from 'zod';
import { MAX_PAISE } from './money';

// Building blocks reused by model, request and response schemas.

export const Id = z.string().uuid().describe('UUID');

/** Strictly positive integer paise, never a float. ₹340 = 34000. */
export const PaiseAmount = z
  .number()
  .int('Amount must be whole paise')
  .positive('Amount must be greater than zero')
  .max(MAX_PAISE)
  .describe('Amount in integer paise (₹1 = 100)');

/** Integer paise that may be zero: balances, limits, totals. */
export const PaiseOrZero = z.number().int().min(0).max(MAX_PAISE).describe('Amount in integer paise, may be 0');

/** Indian mobile number in E.164 form, e.g. +919900000002. */
export const Phone = z
  .string()
  .regex(/^\+91[6-9]\d{9}$/, 'Phone must look like +91XXXXXXXXXX')
  .describe('Indian mobile number in E.164 format');

/** Generated on the device before the first attempt and reused on every retry. */
export const ClientTxnId = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, - or _')
  .describe('Client-generated transaction ID, reused on retries to dedupe');

export const IsoDateTime = z.string().datetime({ offset: true }).describe('ISO 8601 timestamp');

export const Otp = z.string().regex(/^\d{6}$/, 'OTP is 6 digits').describe('6-digit OTP (simulated)');

/** Cursor pagination for list endpoints. */
export const PageQuery = z.object({
  cursor: z.string().min(1).optional().describe('Opaque cursor from the previous page'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof PageQuery>;

export const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const IdParams = z.object({ id: Id });
