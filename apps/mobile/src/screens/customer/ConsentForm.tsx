import { Pressable, View } from 'react-native';
import { Text, TextInput } from '../../ui/Text';
import { useI18n } from '../../i18n';
import { ConsentScope } from '@udaan/shared';
import { Button, Card, Notice, ui } from './ui';

// What the customer agrees to share, in plain words. The lender reads the first two; UPI history is optional.
export const SCOPES: Array<{ scope: ConsentScope; title: string; detail: string; required: boolean }> = [
  { scope: ConsentScope.KHATA_SUMMARY, title: 'Khata summary', detail: 'Shops you buy from and how much you owe each one.', required: true },
  { scope: ConsentScope.REPAYMENT_HISTORY, title: 'Repayment history', detail: 'When you took udhaar and when you paid it back.', required: true },
  { scope: ConsentScope.UPI_HISTORY, title: 'UPI payments (optional)', detail: 'Postpaid payments you make. Not used by the lender yet.', required: false },
];
export const REQUIRED_SCOPES = SCOPES.filter((s) => s.required).map((s) => s.scope);

export type ConsentFormProps = {
  selected: ConsentScope[];
  onToggle: (scope: ConsentScope) => void;
  otpSentTo: string | null;
  otp: string;
  onOtpChange: (otp: string) => void;
  onSendOtp: () => void;
  onSubmit: () => void;
  onResendOtp: () => void;
  /** True while an earlier submit's outcome is unknown: the payload must not change before it is resent. */
  locked: boolean;
  busy: boolean;
  error: string | null;
};

export function ConsentForm(props: ConsentFormProps) {
  const { t } = useI18n();
  const missingRequired = REQUIRED_SCOPES.some((s) => !props.selected.includes(s));
  const otpReady = /^\d{6}$/.test(props.otp);
  const canSubmit = !props.busy && !missingRequired && !!props.otpSentTo && otpReady;
  return (
    <Card title={t('Share your khata with the lender')}>
      <Text style={ui.body}>{t('The lender can read only what you tick below, for credit checks, until you revoke it. You can stop sharing any time in Settings; it takes effect immediately.')}</Text>
      {SCOPES.map(({ scope, title, detail, required }) => {
        const on = props.selected.includes(scope);
        return (
          <Pressable
            key={scope}
            testID={`scope-${scope}`}
            onPress={props.locked ? undefined : () => props.onToggle(scope)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on, disabled: props.locked }}
            style={[ui.pill, { borderRadius: 12, paddingVertical: 10 }, on && ui.pillActive]}
          >
            <Text style={[ui.label, on && ui.pillTextActive]}>{on ? '☑' : '☐'} {t(title)}{required ? ` · ${t('required')}` : ''}</Text>
            <Text style={[ui.caption, on && ui.pillTextActive]}>{t(detail)}</Text>
          </Pressable>
        );
      })}
      {missingRequired ? <Notice tone="info" text={t('The lender needs your khata summary and repayment history to check your limit.')} /> : null}

      {props.otpSentTo ? (
        <View style={{ gap: 6 }}>
          <Text style={ui.label}>{t('OTP sent to {phone}', { phone: props.otpSentTo })}</Text>
          <TextInput
            testID="consent-otp"
            editable={!props.locked}
            returnKeyType="done"
            onSubmitEditing={() => { if (canSubmit) props.onSubmit(); }}
            value={props.otp}
            onChangeText={(value: string) => props.onOtpChange(value.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            maxLength={6}
            placeholder={t('6-digit OTP')}
            style={ui.input}
            accessibilityLabel={t('OTP')}
          />
          <Text style={ui.caption}>{t('Demo: the OTP is simulated (123456). No SMS is sent.')}</Text>
          {!props.locked ? <Pressable testID="resend-otp" onPress={props.busy ? undefined : props.onResendOtp} accessibilityRole="button"><Text style={ui.link}>{t('Resend OTP')}</Text></Pressable> : null}
        </View>
      ) : (
        <Button testID="send-otp" label={t('Send OTP to agree')} onPress={props.onSendOtp} disabled={props.busy || missingRequired} />
      )}
      {props.locked ? <Notice tone="info" text={t('Checking whether your consent was saved. Your choices stay as sent until we know.')} /> : null}
      {props.error ? <Notice text={props.error} /> : null}
      {props.otpSentTo ? (
        <Button testID="give-consent" label={props.busy ? t('Saving…') : t('I agree, share my khata')} onPress={props.onSubmit} disabled={!canSubmit} />
      ) : null}
    </Card>
  );
}
