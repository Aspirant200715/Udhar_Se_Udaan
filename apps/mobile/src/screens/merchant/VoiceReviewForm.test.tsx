import { act } from 'react';
import { createRoot, type TestInstance } from 'test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { LedgerEntryType, type MerchantCustomer, type VoiceExtraction } from '@udaan/shared';
import { VoiceReviewForm } from './VoiceReviewForm';

const customer: MerchantCustomer = {
  id: 'e930bb23-d921-4921-a58d-530850e2ee7e',
  merchantId: '9e727c3f-1373-4dd8-9a21-7405c4d22389',
  customerId: '95fc35ae-98c9-451d-819d-c390c67c98f0',
  displayName: 'Sunita didi',
  customerName: 'Sunita Devi',
  customerPhone: '+919900000002',
  outstandingPaise: 0,
  lastEntryAt: null,
};

const extraction: VoiceExtraction = {
  transcript: 'Sunita didi, 340 rupees udhaar',
  language: 'en-IN',
  customerName: 'Sunita',
  candidates: [{ merchantCustomerId: customer.id, displayName: customer.displayName, score: 0.98 }],
  amountPaise: 34_000,
  type: LedgerEntryType.UDHAAR,
  confidence: 0.64,
};

describe('VoiceReviewForm', () => {
  it('shows low-confidence text for manual review and submits only after an explicit confirm tap', () => {
    const onConfirm = vi.fn();
    const onCustomerChange = vi.fn();
    const root = createRoot({ textComponentTypes: ['Text'] });
    const renderForm = (customerId: string) => root.render(
      <VoiceReviewForm
        extraction={extraction} customers={[customer]} customerId={customerId} amountText="340"
        entryType={LedgerEntryType.UDHAAR} busy={false} error={null}
        onCustomerChange={onCustomerChange} onAmountChange={vi.fn()} onTypeChange={vi.fn()} onConfirm={onConfirm}
      />,
    );
    act(() => renderForm(''));

    expect(treeText(root.container)).toContain('Manual review required');
    expect(treeText(root.container)).toContain('Sunita didi');
    expect(onConfirm).not.toHaveBeenCalled();
    const suggestedCustomer = root.container.queryAll((node) =>
      node.type === 'Pressable' && node.props.accessibilityRole === 'button' && treeText(node).includes('Sunita didi'),
    )[0]!;
    act(() => suggestedCustomer.props.onPress());
    expect(onCustomerChange).toHaveBeenCalledWith(customer.id);
    act(() => renderForm(customer.id));
    const confirm = root.container.queryAll((node) =>
      node.type === 'Pressable' && node.props.accessibilityRole === 'button' &&
      treeText(node).includes('Confirm transaction'),
    )[0]!;
    act(() => confirm.props.onPress());
    expect(onConfirm).toHaveBeenCalledOnce();
    act(() => root.unmount());
  });

  it('keeps the transaction confirm button disabled while a write is pending', () => {
    const root = createRoot({ textComponentTypes: ['Text'] });
    act(() => root.render(
      <VoiceReviewForm
        extraction={extraction} customers={[customer]} customerId={customer.id} amountText="340"
        entryType={LedgerEntryType.UDHAAR} busy error={null}
        onCustomerChange={vi.fn()} onAmountChange={vi.fn()} onTypeChange={vi.fn()} onConfirm={vi.fn()}
      />,
    ));
    const confirm = root.container.queryAll((node) => node.type === 'Pressable' && treeText(node).includes('Saving…'))[0]!;
    expect(confirm.props.accessibilityState.disabled).toBe(true);
    act(() => root.unmount());
  });
});

function treeText(node: TestInstance): string {
  return node.children.map((child) => typeof child === 'string' ? child : treeText(child)).join('');
}
