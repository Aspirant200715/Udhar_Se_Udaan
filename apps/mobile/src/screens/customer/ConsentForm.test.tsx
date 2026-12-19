import { act } from 'react';
import { createRoot } from 'test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { ConsentScope } from '@udaan/shared';
import { ConsentForm, REQUIRED_SCOPES, type ConsentFormProps } from './ConsentForm';
import { byTestId, treeText } from './testUtils';

const base = (overrides: Partial<ConsentFormProps> = {}): ConsentFormProps => ({
  selected: [...REQUIRED_SCOPES], onToggle: vi.fn(), otpSentTo: null, otp: '', onOtpChange: vi.fn(),
  onSendOtp: vi.fn(), onSubmit: vi.fn(), onResendOtp: vi.fn(), locked: false, busy: false, error: null, ...overrides,
});

function render(props: ConsentFormProps) {
  const root = createRoot({ textComponentTypes: ['Text'] });
  act(() => root.render(<ConsentForm {...props} />));
  return root;
}

describe('ConsentForm', () => {
  it('needs the scopes the lender reads before it will send an OTP', () => {
    const props = base({ selected: [ConsentScope.KHATA_SUMMARY] });
    const root = render(props);
    expect(treeText(root.container)).toContain('needs your khata summary and repayment history');
    expect(byTestId(root.container, 'send-otp')!.props.accessibilityState.disabled).toBe(true);
    act(() => byTestId(root.container, `scope-${ConsentScope.REPAYMENT_HISTORY}`)!.props.onPress());
    expect(props.onToggle).toHaveBeenCalledWith(ConsentScope.REPAYMENT_HISTORY);
    act(() => root.unmount());
  });

  it('only submits with an OTP that was sent and is 6 digits, and keeps digits only', () => {
    const props = base({ otpSentTo: '+91 ••••• 00002', otp: '1234' });
    const root = render(props);
    expect(byTestId(root.container, 'give-consent')!.props.accessibilityState.disabled).toBe(true);
    act(() => byTestId(root.container, 'consent-otp')!.props.onChangeText('12a34567'));
    expect(props.onOtpChange).toHaveBeenCalledWith('123456');
    act(() => root.unmount());

    const ready = base({ otpSentTo: '+91 ••••• 00002', otp: '123456' });
    const root2 = render(ready);
    act(() => byTestId(root2.container, 'give-consent')!.props.onPress());
    expect(ready.onSubmit).toHaveBeenCalledOnce();
    expect(treeText(root2.container)).toContain('until you revoke it');
    act(() => byTestId(root2.container, 'resend-otp')!.props.onPress());
    expect(ready.onResendOtp).toHaveBeenCalledOnce();
    act(() => root2.unmount());
  });

  it('blocks a second submit while saving and shows server errors', () => {
    const root = render(base({ otpSentTo: 'x', otp: '123456', busy: true, error: 'Wrong OTP' }));
    expect(byTestId(root.container, 'give-consent')!.props.accessibilityState.disabled).toBe(true);
    expect(treeText(root.container)).toContain('Wrong OTP');
    act(() => root.unmount());
  });

  it('freezes scopes and OTP while an earlier submit is unconfirmed, but still lets it be resent', () => {
    const props = base({ otpSentTo: 'x', otp: '123456', locked: true });
    const root = render(props);
    const scope = byTestId(root.container, `scope-${ConsentScope.KHATA_SUMMARY}`)!;
    expect(scope.props.onPress).toBeUndefined();
    expect(byTestId(root.container, 'consent-otp')!.props.editable).toBe(false);
    expect(byTestId(root.container, 'resend-otp')).toBeUndefined();
    act(() => byTestId(root.container, 'give-consent')!.props.onPress());
    expect(props.onSubmit).toHaveBeenCalledOnce();
    act(() => root.unmount());
  });
});
