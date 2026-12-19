import { describe, expect, it, vi } from 'vitest';
import type { ApiResponse } from '@udaan/shared';
import { submitWithRetry } from './submit';

const fail = (code: string): ApiResponse<number> => ({ ok: false, error: { code: code as never, message: code }, requestId: 'r' });
const ok = (data: number): ApiResponse<number> => ({ ok: true, data, requestId: 'r' });
const noWait = () => Promise.resolve();

describe('submitWithRetry', () => {
  it('resends the same request after a timeout until the server answers', async () => {
    const send = vi.fn().mockResolvedValueOnce(fail('INTERNAL')).mockResolvedValueOnce(fail('REQUEST_IN_PROGRESS')).mockResolvedValueOnce(ok(7));
    const onRetry = vi.fn();
    expect(await submitWithRetry(send, { wait: noWait, onRetry })).toEqual({ kind: 'ok', data: 7 });
    expect(send).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('stops at a business rejection without retrying', async () => {
    const send = vi.fn().mockResolvedValue(fail('OVERPAYMENT'));
    expect(await submitWithRetry(send, { wait: noWait })).toMatchObject({ kind: 'rejected', code: 'OVERPAYMENT' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports an uncertain outcome instead of failing when it never hears back', async () => {
    const send = vi.fn().mockResolvedValue(fail('INTERNAL'));
    expect(await submitWithRetry(send, { attempts: 3, wait: noWait })).toEqual({ kind: 'uncertain', message: 'INTERNAL' });
    expect(send).toHaveBeenCalledTimes(3);
  });
});
