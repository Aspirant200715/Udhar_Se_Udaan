import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { colors, shadow } from '../../ui/theme';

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

/** The big number on a screen: balance owed, Postpaid available. */
export function HeroCard({ label, amount, note, tag }: { label: string; amount: string; note?: string; tag?: string }) {
  return (
    <View style={hero.card}>
      <View style={hero.top}>
        <Text style={hero.label}>{label}</Text>
        {tag ? <Text style={hero.tag}>{tag}</Text> : null}
      </View>
      <Text style={hero.amount}>{amount}</Text>
      {note ? <Text style={hero.note}>{note}</Text> : null}
    </View>
  );
}

const hero = StyleSheet.create({
  card: { backgroundColor: colors.navy, borderRadius: 22, padding: 22, gap: 6, overflow: 'hidden', borderBottomWidth: 4, borderBottomColor: colors.marigold },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: '#C7D6EA', fontSize: 14, fontWeight: '600' },
  tag: { color: colors.navy, backgroundColor: colors.marigold, fontSize: 12, fontWeight: '800', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  amount: { color: colors.white, fontSize: 38, fontWeight: '800', letterSpacing: -1 },
  note: { color: '#C7D6EA', fontSize: 14, fontWeight: '500' },
});

export const ui = StyleSheet.create({
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 18, padding: 18, gap: 12, ...shadow },
  cardTitle: { color: colors.navy, fontWeight: '800', fontSize: 18, letterSpacing: -0.2 },
  body: { color: colors.ink, fontSize: 15, lineHeight: 23 },
  caption: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  label: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  input: { minHeight: 54, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 16, color: colors.ink, fontSize: 17, fontWeight: '600' },
  button: { minHeight: 54, borderRadius: 14, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12 },
  buttonSecondary: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.line },
  buttonDanger: { backgroundColor: colors.danger },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 16, textAlign: 'center' },
  buttonTextSecondary: { color: colors.navy },
  disabled: { opacity: 0.45 },
  notice: { borderRadius: 14, backgroundColor: colors.dangerSoft, padding: 14 },
  noticeInfo: { backgroundColor: colors.blueSoft },
  noticeSuccess: { backgroundColor: colors.successSoft },
  noticeText: { color: colors.danger, fontSize: 14, lineHeight: 21, fontWeight: '500' },
  noticeTextInfo: { color: colors.navy },
  noticeTextSuccess: { color: colors.success, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6 },
  rowLabel: { color: colors.muted, fontSize: 15, flexShrink: 1 },
  rowValue: { color: colors.ink, fontSize: 15, fontWeight: '700', textAlign: 'right', flexShrink: 1 },
  pill: { borderRadius: 22, borderColor: colors.line, borderWidth: 1.5, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  pillTextActive: { color: colors.white },
  pills: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  screen: { padding: 16, gap: 14, paddingBottom: 36 },
  big: { color: colors.navy, fontSize: 34, fontWeight: '800', letterSpacing: -0.8 },
  link: { color: colors.blue, fontWeight: '700', fontSize: 15, paddingVertical: 4 },
});
