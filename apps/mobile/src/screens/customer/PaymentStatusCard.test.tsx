import { act } from 'react';
import { createRoot } from 'test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { PaymentAttempt } from '@udaan/shared';
import { PaymentStatusCard, type PayState } from './PaymentStatusCard';
import { byTestId, treeText } from './testUtils';

const payment = (overrides: Partial<PaymentAttempt> = {}): PaymentAttempt => ({
  id: '5b0a1c9e-7d1f-4e55-9c55-0d5c2f0a9e11', accountId: 'a1', merchantId: 'm1', merchantShopName: 'Shree Ganesh Kirana',
  clientTxnId: 'pay-123456789', amountPaise: 12_000, status: 'AUTHORIZED', failureReason: null,
  createdAt: '2026-12-19T10:00:00.000Z', updatedAt: '2026-12-19T10:00:00.000Z', ...overrides,
});

function render(state: PayState) {
  const onCheckAgain = vi.fn();
  const onDone = vi.fn();
  const root = createRoot({ textComponentTypes: ['Text'] });
  act(() => root.render(<PaymentStatusCard state={state} onCheckAgain={onCheckAgain} onDone={onDone} />));
  return { root, onCheckAgain, onDone, text: treeText(root.container) };
}

describe('PaymentStatusCard', () => {
  it('after a timeout offers only a status check, never paying again', () => {
    const { root, onCheckAgain, text } = render({ phase: 'uncertain', message: 'Network error' });
    expect(text).toContain("Don't start a new payment");
    expect(text).toContain('not charged again');
    expect(text.toLowerCase()).not.toContain('pay again?');
    act(() => byTestId(root.container, 'check-again')!.props.onPress());
    expect(onCheckAgain).toHaveBeenCalledOnce();
    act(() => root.unmount());
  });

  it('shows the shop and amount for a successful payment', () => {
    const { root, text } = render({ phase: 'done', payment: payment() });
    expect(text).toContain('₹120');
    expect(text).toContain('Shree Ganesh Kirana');
    expect(text).toContain('Payment authorized');
    act(() => root.unmount());
  });

  it('explains a stored failed payment in plain words', () => {
    const noCredit = render({ phase: 'done', payment: payment({ status: 'FAILED', failureReason: 'INSUFFICIENT_CREDIT' }) });
    expect(noCredit.text).toContain('Not enough Postpaid balance');
    act(() => noCredit.root.unmount());
    const paused = render({ phase: 'done', payment: payment({ status: 'FAILED', failureReason: 'ACCOUNT_NOT_ACTIVE' }) });
    expect(paused.text).toContain('paused');
    act(() => paused.root.unmount());
  });

  it('tells the user it is still confirming while retrying', () => {
    const { root, text } = render({ phase: 'checking', attempt: 1 });
    expect(text).toContain("won't be charged twice");
    act(() => root.unmount());
  });
});
