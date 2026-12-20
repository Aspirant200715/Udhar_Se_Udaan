import { Pressable, StyleSheet, View } from 'react-native';
import { useI18n } from '../../i18n';
import { Text, TextInput } from '../../ui/Text';
import { LedgerEntryType, type MerchantCustomer, type VoiceExtraction } from '@udaan/shared';
import { colors } from '../../ui/theme';

type Props = {
  extraction: VoiceExtraction | null;
  customers: MerchantCustomer[];
  customerId: string;
  amountText: string;
  entryType: typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT;
  busy: boolean;
  error: string | null;
  retry?: () => void;
  onCustomerChange: (id: string) => void;
  onAmountChange: (value: string) => void;
  onTypeChange: (type: typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT) => void;
  onConfirm: () => void;
};

export function VoiceReviewForm({
  extraction,
  customers,
  customerId,
  amountText,
  entryType,
  busy,
  error,
  retry,
  onCustomerChange,
  onAmountChange,
  onTypeChange,
  onConfirm,
}: Props) {
  const { t } = useI18n();
  // Top matches by score first; the rest stay available below. Nothing is preselected.
  const top = [...(extraction?.candidates ?? [])].sort((a, b) => b.score - a.score).slice(0, 3);
  const candidateIds = new Set(top.map((candidate) => candidate.merchantCustomerId));
  const suggested = top.flatMap((c) => customers.filter((customer) => customer.id === c.merchantCustomerId));
  const otherCustomers = customers.filter((customer) => !candidateIds.has(customer.id));
  const availableCandidates = top
    .filter((candidate) => !customers.some((customer) => customer.id === candidate.merchantCustomerId))
    .map((candidate) => ({ id: candidate.merchantCustomerId, displayName: candidate.displayName }));
  // Phone endings tell apart customers who share a name.
  const last4 = new Map(extraction?.candidates.flatMap((c) => (c.phoneLast4 ? [[c.merchantCustomerId, c.phoneLast4] as const] : [])));
  const label = (id: string, name: string) => (last4.has(id) ? `${name} · …${last4.get(id)}` : name);
  const selectedName =
    customers.find((customer) => customer.id === customerId)?.displayName ??
    extraction?.candidates.find((candidate) => candidate.merchantCustomerId === customerId)?.displayName;

  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{t('Check before saving')}</Text>
      {extraction ? (
        <>
          <Text style={s.caption}>{t('What we heard')}</Text>
          <Text style={s.transcript}>{extraction.transcript}</Text>
          <Text style={[s.caption, extraction.confidence < 0.7 && s.warningText]}>
            {t('Confidence {pct}%', { pct: Math.round(extraction.confidence * 100) })}{extraction.confidence < 0.7 ? ` · ${t('Manual review required')}` : ''}
          </Text>
          {extraction.aiAssisted ? <Text style={s.caption}>{t('Understood with AI')}</Text> : null}
          {extraction.ambiguous ? (
            <Text style={[s.caption, s.warningText]}>{t('More than one customer has this name. Check the phone number and pick one.')}</Text>
          ) : null}
        </>
      ) : null}
      <Text style={s.fieldLabel}>{t('Customer')}</Text>
      <Text style={s.selectedCustomer}>
        {selectedName ? label(customerId, selectedName) : t('Pick a customer below')}
      </Text>
      {suggested.length ? <Text style={s.caption}>{t('Best matches first')}</Text> : null}
      <View style={s.customerList}>
        {[...suggested, ...availableCandidates, ...otherCustomers].map((customer) => {
          const selected = customer.id === customerId;
          return (
            <Pressable
              key={customer.id}
              onPress={() => onCustomerChange(customer.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={[s.customerChip, selected && s.customerChipSelected]}
            >
              <Text style={[s.customerChipText, selected && s.customerChipTextSelected]}>{label(customer.id, customer.displayName)}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={s.fieldLabel}>{t('Amount (₹)')}</Text>
      <TextInput
        value={amountText}
        onChangeText={onAmountChange}
        placeholder="340"
        keyboardType="decimal-pad"
        style={s.input}
        accessibilityLabel={t('Amount in rupees')}
      />
      <Text style={s.fieldLabel}>{t('Type')}</Text>
      <View style={s.row}>
        <Pill label={t('Udhaar (credit given)')} active={entryType === LedgerEntryType.UDHAAR} onPress={() => onTypeChange(LedgerEntryType.UDHAAR)} />
        <Pill label={t('Repayment')} active={entryType === LedgerEntryType.REPAYMENT} onPress={() => onTypeChange(LedgerEntryType.REPAYMENT)} />
      </View>
      <Pressable
        onPress={onConfirm}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        style={[s.actionButton, busy && s.disabled]}
      >
        <Text style={s.actionButtonText}>{busy ? t('Saving…') : t('Confirm transaction')}</Text>
      </Pressable>
      {error ? (
        <View style={s.errorBox}>
          <Text style={s.errorText}>{error}</Text>
          {retry ? <Pressable onPress={retry} accessibilityRole="button"><Text style={s.link}>{t('Retry')}</Text></Pressable> : null}
        </View>
      ) : null}
    </View>
  );
}

function Pill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }} style={[s.pill, active && s.pillActive]}>
      <Text style={[s.pillText, active && s.pillTextActive]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 18, padding: 18, gap: 10 },
  cardTitle: { color: colors.navy, fontWeight: '800', fontSize: 18 },
  caption: { color: colors.muted, fontSize: 13 },
  transcript: { color: colors.ink, fontSize: 17, lineHeight: 24, fontWeight: '500' },
  warningText: { color: colors.warning, fontWeight: '600' },
  fieldLabel: { color: colors.muted, fontWeight: '500', fontSize: 13, marginTop: 6 },
  selectedCustomer: { color: colors.navy, fontWeight: '600', fontSize: 15 },
  customerList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  customerChip: { borderWidth: 1, borderColor: colors.line, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.white },
  customerChipSelected: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  customerChipText: { color: colors.ink, fontSize: 13 },
  customerChipTextSelected: { color: colors.blue, fontWeight: '600' },
  input: { minHeight: 54, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, color: colors.ink, fontSize: 16 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  pill: { borderRadius: 18, borderColor: colors.line, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 13, fontWeight: '500' },
  pillTextActive: { color: colors.white },
  actionButton: { minHeight: 54, borderRadius: 12, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12, marginTop: 4 },
  actionButtonText: { color: colors.white, fontWeight: '700', fontSize: 16, textAlign: 'center' },
  disabled: { opacity: 0.6 },
  errorBox: { borderRadius: 10, backgroundColor: colors.dangerSoft, padding: 10, gap: 6 },
  errorText: { color: colors.danger, fontSize: 13, lineHeight: 19 },
  link: { color: colors.blue, fontWeight: '600' },
});
