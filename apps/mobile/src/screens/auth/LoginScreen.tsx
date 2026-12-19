import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Otp, Phone } from '@udaan/shared';
import { requestOtp, verifyOtp } from '../../api/auth';
import { useAuth } from '../../auth/AuthContext';
import { colors } from '../../ui/theme';

// Owner: @Aspirant200715 · Issue #3. Phone → simulated OTP → session.

type Step = { name: 'phone' } | { name: 'otp'; phone: string };

export default function LoginScreen() {
  const { signIn } = useAuth();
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
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Text style={s.brand}>
        Udhaar se <Text style={{ color: colors.blue }}>Udaan</Text>
      </Text>
      <Text style={s.tagline}>Your khata, now your credit history.</Text>

      {step.name === 'phone' ? (
        <View>
          <Text style={s.label}>Mobile number</Text>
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
              accessibilityLabel="Mobile number"
              maxLength={10}
            />
          </View>
          <Button label="Send OTP" onPress={sendOtp} disabled={!phoneValid || busy} busy={busy} />
        </View>
      ) : (
        <View>
          <Text style={s.label}>Enter the 6-digit OTP sent to {step.phone}</Text>
          <TextInput
            style={[s.input, s.otp]}
            value={otp}
            onChangeText={(t) => setOtp(t.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            accessibilityLabel="One-time password"
            maxLength={6}
            autoFocus
          />
          {__DEV__ ? <Text style={s.hint}>Prototype: OTP is simulated (default 123456).</Text> : null}
          <Button label="Verify and continue" onPress={() => confirmOtp(step.phone)} disabled={!otpValid || busy} busy={busy} />
          <Pressable onPress={() => { setStep({ name: 'phone' }); setError(null); }} accessibilityRole="button" style={s.link}>
            <Text style={s.linkText}>Change number</Text>
          </Pressable>
        </View>
      )}

      {error ? (
        <Text style={s.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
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
  screen: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: colors.surface },
  brand: { fontSize: 32, fontWeight: '800', color: colors.navy },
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
