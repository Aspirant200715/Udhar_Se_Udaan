import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';

// Small building blocks for the customer screens, in the merchant app's visual language.

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={ui.card}>
      {title ? <Text style={ui.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function Button({ label, onPress, disabled, tone = 'primary', testID }: {
  label: string; onPress: () => void; disabled?: boolean; tone?: 'primary' | 'secondary' | 'danger'; testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={[ui.button, tone === 'secondary' && ui.buttonSecondary, tone === 'danger' && ui.buttonDanger, disabled && ui.disabled]}
    >
      <Text style={[ui.buttonText, tone === 'secondary' && ui.buttonTextSecondary]}>{label}</Text>
    </Pressable>
  );
}

export function Notice({ text, tone = 'error' }: { text: string; tone?: 'error' | 'info' | 'success' }) {
  return (
    <View style={[ui.notice, tone === 'info' && ui.noticeInfo, tone === 'success' && ui.noticeSuccess]} accessibilityRole="alert">
      <Text style={[ui.noticeText, tone === 'info' && ui.noticeTextInfo, tone === 'success' && ui.noticeTextSuccess]}>{text}</Text>
    </View>
  );
}

export function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={ui.row}>
      <Text style={ui.rowLabel}>{label}</Text>
      <Text style={ui.rowValue}>{value}</Text>
    </View>
  );
}

export const ui = StyleSheet.create({
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
  cardTitle: { color: colors.navy, fontWeight: '600', fontSize: 16 },
  body: { color: colors.ink, fontSize: 14, lineHeight: 21 },
  caption: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  label: { color: colors.ink, fontWeight: '600', fontSize: 14 },
  input: { minHeight: 48, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, color: colors.ink, fontSize: 16 },
  button: { minHeight: 48, borderRadius: 12, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  buttonSecondary: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  buttonDanger: { backgroundColor: colors.danger },
  buttonText: { color: colors.white, fontWeight: '600', fontSize: 15, textAlign: 'center' },
  buttonTextSecondary: { color: colors.blue },
  disabled: { opacity: 0.5 },
  notice: { borderRadius: 12, backgroundColor: colors.dangerSoft, padding: 12 },
  noticeInfo: { backgroundColor: colors.blueSoft },
  noticeSuccess: { backgroundColor: colors.successSoft },
  noticeText: { color: colors.danger, fontSize: 13, lineHeight: 19 },
  noticeTextInfo: { color: colors.navy },
  noticeTextSuccess: { color: colors.success, fontWeight: '600' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  rowLabel: { color: colors.muted, fontSize: 14, flexShrink: 1 },
  rowValue: { color: colors.ink, fontSize: 14, fontWeight: '600', textAlign: 'right', flexShrink: 1 },
  pill: { borderRadius: 18, borderColor: colors.line, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 13, fontWeight: '500' },
  pillTextActive: { color: colors.white },
  pills: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  screen: { padding: 16, gap: 12, paddingBottom: 32 },
  big: { color: colors.navy, fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  link: { color: colors.blue, fontWeight: '600', paddingVertical: 4 },
});
