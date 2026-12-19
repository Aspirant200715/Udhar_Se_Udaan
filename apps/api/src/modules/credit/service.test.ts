import { describe, expect, it } from 'vitest';
import { KFSSchema } from '@udaan/shared';
import { buildKfs, computeDueDate, effectiveOfferStatus } from './service';

describe('credit offer helpers', () => {
  it('builds a valid KFS whose version changes whenever the terms change', () => {
    const kfs = buildKfs(50_000);
    expect(KFSSchema.parse(kfs)).toEqual(kfs);
    expect(kfs.limitPaise).toBe(50_000);
    expect(buildKfs(50_000).version).toBe(kfs.version);
    expect(buildKfs(60_000).version).not.toBe(kfs.version);
    expect(kfs.version).toMatch(/^kfs-v1-[0-9a-f]{12}$/);
  });

  it('shows an OFFERED offer as EXPIRED from its expiresAt onward, before the job runs', () => {
    const now = new Date('2026-12-19T12:00:00.000Z');
    const at = (ms: number) => new Date(now.getTime() + ms);
    expect(effectiveOfferStatus({ status: 'OFFERED', expiresAt: at(1) }, now)).toBe('OFFERED');
    expect(effectiveOfferStatus({ status: 'OFFERED', expiresAt: at(0) }, now)).toBe('EXPIRED');
    expect(effectiveOfferStatus({ status: 'OFFERED', expiresAt: at(-1) }, now)).toBe('EXPIRED');
    expect(effectiveOfferStatus({ status: 'ACCEPTED', expiresAt: at(-1) }, now)).toBe('ACCEPTED');
  });
});

describe('Postpaid due date', () => {
  const day = 24 * 60 * 60 * 1000;
  const t0 = new Date('2026-12-01T10:00:00.000Z');
  const at = (d: number) => new Date(t0.getTime() + d * day);
  const purchases = [
    { amountPaise: 10_000, createdAt: at(5) },
    { amountPaise: 20_000, createdAt: at(0) },
  ];

  it('is interestFreeDays after the oldest purchase not yet fully repaid', () => {
    expect(computeDueDate(purchases, 0, 30)).toEqual(at(30));
    expect(computeDueDate(purchases, 19_999, 30)).toEqual(at(30));
    expect(computeDueDate(purchases, 20_000, 30)).toEqual(at(35));
    expect(computeDueDate(purchases, 30_000, 30)).toBeNull();
    expect(computeDueDate([], 0, 30)).toBeNull();
  });
});
