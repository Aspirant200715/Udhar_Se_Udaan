import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Otp, Phone } from '@udaan/shared';
import { requestOtp, verifyOtp } from '../../api/auth';
import { useAuth } from '../../auth/AuthContext';
import { LANGS, useI18n } from '../../i18n';
import { Text, TextInput } from '../../ui/Text';
import { colors } from '../../ui/theme';

// Owner: @Aspirant200715 · Issue #3. Phone → simulated OTP → session.

type Step = { name: 'phone' } | { name: 'otp'; phone: string };

export default function LoginScreen() {
  const { signIn } = useAuth();
  const { t, lang, setLang } = useI18n();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>({ name: 'phone' });
  const [digits, setDigits] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const phone = `+91${digits}`;
  const phoneValid = Phone.safeParse(phone).success;
  const otpValid = Otp.safeParse(otp).success;

  async function sendOtp() {
    setBusy(true);
    setError(null);
    const res = await requestOtp(phone);
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setOtp('');
    setStep({ name: 'otp', phone });
  }

  async function confirmOtp(forPhone: string) {
    setBusy(true);
    setError(null);
    const res = await verifyOtp(forPhone, otp);
    if (!res.ok) {
      setBusy(false);
      return setError(res.error.message);
    }
    await signIn(res.data); // unmounts this screen
  }

  return (
    <KeyboardAvoidingView style={[s.screen, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={s.langRow}>
        {LANGS.map((l) => (
          <Pressable key={l.code} onPress={() => setLang(l.code)} accessibilityRole="button" accessibilityState={{ selected: lang === l.code }} style={[s.lang, lang === l.code && s.langActive]}>
            <Text style={[s.langText, lang === l.code && s.langTextActive]}>{l.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.body}>
      <Text style={s.brand}>
        Udhaar se <Text style={[s.brand, { color: colors.blue }]}>Udaan</Text>
      </Text>
      <Text style={s.tagline}>{t('Your khata, now your credit history.')}</Text>

      {step.name === 'phone' ? (
        <View>
          <Text style={s.label}>{t('Mobile number')}</Text>
          <View style={s.phoneRow}>
            <Text style={s.prefix}>+91</Text>
            <TextInput
              style={[s.input, { flex: 1 }]}
              value={digits}
              onChangeText={(t) => setDigits(t.replace(/\D/g, '').slice(0, 10))}
              keyboardType="number-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              placeholder="98765 43210"
              accessibilityLabel={t('Mobile number')}
              maxLength={10}
              returnKeyType="send"
              onSubmitEditing={() => { if (phoneValid && !busy) void sendOtp(); }}
            />
          </View>
          <Button label={t('Send OTP')} onPress={sendOtp} disabled={!phoneValid || busy} busy={busy} />
        </View>
      ) : (
        <View>
          <Text style={s.label}>{t('Enter the 6-digit OTP sent to {phone}', { phone: step.phone })}</Text>
          <TextInput
            style={[s.input, s.otp]}
            value={otp}
            onChangeText={(t) => setOtp(t.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            accessibilityLabel={t('One-time password')}
            maxLength={6}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => { if (otpValid && !busy) void confirmOtp(step.phone); }}
          />
          {__DEV__ ? <Text style={s.hint}>{t('Demo: the OTP is simulated (123456).')}</Text> : null}
          <Button label={t('Verify and continue')} onPress={() => confirmOtp(step.phone)} disabled={!otpValid || busy} busy={busy} />
          <Pressable onPress={() => { setStep({ name: 'phone' }); setError(null); }} accessibilityRole="button" style={s.link}>
            <Text style={s.linkText}>{t('Change number')}</Text>
          </Pressable>
        </View>
      )}

      {error ? (
        <Text style={s.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

function Button({ label, onPress, disabled, busy }: { label: string; onPress: () => void; disabled: boolean; busy: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      style={[s.button, disabled && s.buttonDisabled]}
    >
      {busy ? <ActivityIndicator color={colors.white} /> : <Text style={s.buttonText}>{label}</Text>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24, backgroundColor: colors.surface },
  body: { flex: 1, justifyContent: 'center' },
  langRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 6 },
  lang: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  langActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  langText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  langTextActive: { color: colors.white },
  brand: { fontSize: 32, fontWeight: '700', color: colors.navy, letterSpacing: -0.5 },
  tagline: { fontSize: 16, color: colors.muted, marginTop: 6, marginBottom: 36 },
  label: { fontSize: 15, fontWeight: '600', color: colors.ink, marginBottom: 8 },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  prefix: { fontSize: 18, fontWeight: '600', color: colors.ink, paddingHorizontal: 12, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  input: { fontSize: 18, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, color: colors.ink },
  otp: { letterSpacing: 8, textAlign: 'center', fontSize: 24 },
  hint: { fontSize: 13, color: colors.muted, marginTop: 8 },
  button: { marginTop: 20, height: 52, borderRadius: 14, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  buttonDisabled: { opacity: 0.45 },
  buttonText: { color: colors.white, fontSize: 16, fontWeight: '700' },
  link: { alignSelf: 'center', padding: 12, marginTop: 4 },
  linkText: { color: colors.blue, fontWeight: '600' },
  error: { marginTop: 16, color: colors.danger, fontSize: 14 },
});
