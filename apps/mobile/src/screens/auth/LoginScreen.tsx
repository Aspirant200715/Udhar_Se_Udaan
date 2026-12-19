import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Otp, Phone } from '@udaan/shared';
import { requestOtp, verifyOtp } from '../../api/auth';
import { useAuth } from '../../auth/AuthContext';
import { LANGS, useI18n } from '../../i18n';
import { Icon, type IconName } from '../../ui/Icon';
import { useKeyboardVisible } from '../../ui/Chrome';
import { Text, TextInput } from '../../ui/Text';
import { colors } from '../../ui/theme';

// Owner: @Aspirant200715 · Issue #3. Phone → simulated OTP → session.

/** Public demo build: only the seeded demo accounts can log in (server LOGIN_MODE=demo). */
const DEMO_MODE = process.env.EXPO_PUBLIC_DEMO_MODE === 'true' || __DEV__;

type Step = { name: 'phone' } | { name: 'otp'; phone: string };

export default function LoginScreen() {
  const { signIn } = useAuth();
  const { t, lang, setLang } = useI18n();
  const insets = useSafeAreaInsets();
  const typing = useKeyboardVisible();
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

  const points: Array<{ icon: IconName; text: string }> = [
    { icon: 'mic', text: t('Speak your khata, no typing') },
    { icon: 'shield', text: t('Every entry confirmed by your customer') },
    { icon: 'plane', text: t('Good repayments become credit') },
  ];

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={[s.hero, { paddingTop: insets.top + 12 }]}>
        <StatusBar style="light" />
      {!typing ? <View style={s.langRow}>
          {LANGS.map((l) => (
            <Pressable key={l.code} onPress={() => setLang(l.code)} accessibilityRole="button" accessibilityState={{ selected: lang === l.code }} style={[s.lang, lang === l.code && s.langActive]}>
              <Text style={[s.langText, lang === l.code && s.langTextActive]}>{l.label}</Text>
            </Pressable>
          ))}
        </View> : null}
        <View style={{ flex: 1 }} />
        {!typing ? <View style={s.mark}><Icon name="plane" size={26} color={colors.navy} strong /></View> : null}
        <Text style={s.brand}>Udhaar se <Text style={[s.brand, { color: colors.marigold }]}>Udaan</Text></Text>
        <Text style={s.tagline}>{t('Your khata, now your credit history.')}</Text>
        {step.name === 'phone' && !typing ? (
          <View style={s.points}>
            {points.map((p) => (
              <View key={p.icon} style={s.point}>
                <View style={s.pointIcon}><Icon name={p.icon} size={16} color={colors.marigold} strong /></View>
                <Text style={s.pointText}>{p.text}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      <View style={[s.sheet, { paddingBottom: insets.bottom + 20 }]}>
        {step.name === 'phone' ? (
          <View>
            <Text style={s.sheetTitle}>{t('Log in with your mobile')}</Text>
            <Text style={s.label}>{t('Mobile number')}</Text>
            <View style={s.phoneRow}>
              <Text style={s.prefix}>+91</Text>
              <TextInput
                style={[s.input, { flex: 1 }]}
                value={digits}
                onChangeText={(v) => setDigits(v.replace(/\D/g, '').slice(0, 10))}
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
            {DEMO_MODE ? (
              <View style={s.demoRow}>
                <Text style={s.demoLabel}>{t('Try the demo')}</Text>
                <Pressable onPress={() => setDigits('9900000001')} accessibilityRole="button" style={s.demoChip}><Text style={s.demoChipText}>{t('Shopkeeper')}</Text></Pressable>
                <Pressable onPress={() => setDigits('9900000002')} accessibilityRole="button" style={s.demoChip}><Text style={s.demoChipText}>{t('Customer')}</Text></Pressable>
              </View>
            ) : null}
          </View>
        ) : (
          <View>
            <Text style={s.sheetTitle}>{t('Enter the OTP')}</Text>
            <Text style={s.label}>{t('Enter the 6-digit OTP sent to {phone}', { phone: step.phone })}</Text>
            <TextInput
              style={[s.input, s.otp]}
              value={otp}
              onChangeText={(v) => setOtp(v.replace(/\D/g, '').slice(0, 6))}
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
        {error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null}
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
  screen: { flex: 1, backgroundColor: colors.navy },
  hero: { flex: 1, paddingHorizontal: 24, paddingBottom: 28, backgroundColor: colors.navy },
  langRow: { alignSelf: 'flex-end', flexDirection: 'row', gap: 6 },
  lang: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' },
  langActive: { backgroundColor: colors.white, borderColor: colors.white },
  langText: { fontSize: 13, fontWeight: '600', color: colors.white },
  langTextActive: { color: colors.navy },
  mark: { width: 52, height: 52, borderRadius: 16, backgroundColor: colors.marigold, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  brand: { fontSize: 36, fontWeight: '800', color: colors.white, letterSpacing: -1 },
  tagline: { fontSize: 17, color: '#C7D6EA', marginTop: 6, fontWeight: '500' },
  points: { marginTop: 22, gap: 12 },
  point: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pointIcon: { width: 30, height: 30, borderRadius: 10, backgroundColor: 'rgba(245,165,36,0.14)', alignItems: 'center', justifyContent: 'center' },
  pointText: { color: colors.white, fontSize: 15, fontWeight: '600', flex: 1 },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 24, paddingTop: 26 },
  sheetTitle: { fontSize: 22, fontWeight: '800', color: colors.navy, marginBottom: 14, letterSpacing: -0.3 },
  label: { fontSize: 14, fontWeight: '600', color: colors.muted, marginBottom: 8 },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  prefix: { fontSize: 18, fontWeight: '700', color: colors.ink, paddingHorizontal: 14, paddingVertical: 15, borderRadius: 14, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface },
  input: { fontSize: 18, fontWeight: '600', paddingHorizontal: 16, paddingVertical: 14, borderRadius: 14, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.white, color: colors.ink },
  otp: { letterSpacing: 10, textAlign: 'center', fontSize: 26, fontWeight: '700' },
  hint: { fontSize: 13, color: colors.muted, marginTop: 10 },
  button: { marginTop: 18, height: 56, borderRadius: 16, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  buttonDisabled: { opacity: 0.45 },
  buttonText: { color: colors.white, fontSize: 17, fontWeight: '700' },
  link: { alignSelf: 'center', padding: 12, marginTop: 4 },
  linkText: { color: colors.blue, fontWeight: '700', fontSize: 15 },
  error: { marginTop: 14, color: colors.danger, fontSize: 14, fontWeight: '500' },
  demoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16, flexWrap: 'wrap' },
  demoLabel: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  demoChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: colors.marigoldSoft },
  demoChipText: { color: colors.navy, fontSize: 14, fontWeight: '700' },
});
