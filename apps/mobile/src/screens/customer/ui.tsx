import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  cardTitle: { color: colors.navy, fontWeight: '800', fontSize: 17 },
  body: { color: colors.ink, fontSize: 14, lineHeight: 21 },
  caption: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  label: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  input: { minHeight: 48, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 12, color: colors.ink, fontSize: 16 },
  button: { minHeight: 48, borderRadius: 12, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  buttonSecondary: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.blue },
  buttonDanger: { backgroundColor: colors.danger },
  buttonText: { color: colors.white, fontWeight: '800', textAlign: 'center' },
  buttonTextSecondary: { color: colors.blue },
  disabled: { opacity: 0.5 },
  notice: { borderRadius: 12, backgroundColor: '#FFF1EF', borderColor: '#E6B7B1', borderWidth: 1, padding: 12 },
  noticeInfo: { backgroundColor: '#EEF5FB', borderColor: '#B9D3EA' },
  noticeSuccess: { backgroundColor: '#E5F5EA', borderColor: '#B9DEC4' },
  noticeText: { color: colors.danger, fontSize: 13, lineHeight: 19 },
  noticeTextInfo: { color: colors.navy },
  noticeTextSuccess: { color: '#175A2E', fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  rowLabel: { color: colors.muted, fontSize: 14, flexShrink: 1 },
  rowValue: { color: colors.ink, fontSize: 14, fontWeight: '700', textAlign: 'right', flexShrink: 1 },
  pill: { borderRadius: 20, borderColor: colors.line, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  pillTextActive: { color: colors.white },
  pills: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  screen: { padding: 16, gap: 12, paddingBottom: 32 },
  big: { color: colors.navy, fontSize: 28, fontWeight: '800' },
  link: { color: colors.blue, fontWeight: '700', paddingVertical: 4 },
});
