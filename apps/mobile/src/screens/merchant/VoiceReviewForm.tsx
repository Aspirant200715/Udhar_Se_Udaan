import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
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
  const candidateIds = new Set(extraction?.candidates.map((candidate) => candidate.merchantCustomerId) ?? []);
  const suggested = customers.filter((customer) => candidateIds.has(customer.id));
  const otherCustomers = customers.filter((customer) => !candidateIds.has(customer.id));
  const availableCandidates = (extraction?.candidates ?? [])
    .filter((candidate) => !customers.some((customer) => customer.id === candidate.merchantCustomerId))
    .map((candidate) => ({ id: candidate.merchantCustomerId, displayName: candidate.displayName }));
  const selectedName =
    customers.find((customer) => customer.id === customerId)?.displayName ??
    extraction?.candidates.find((candidate) => candidate.merchantCustomerId === customerId)?.displayName;

  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Review before saving / सेव करने से पहले जाँचें</Text>
      {extraction ? (
        <>
          <Text style={s.caption}>Transcript · {extraction.language}</Text>
          <Text style={s.transcript}>{extraction.transcript}</Text>
          <Text style={[s.caption, extraction.confidence < 0.7 && s.warningText]}>
            Confidence {Math.round(extraction.confidence * 100)}%{extraction.confidence < 0.7 ? ' · Manual review required' : ''}
          </Text>
        </>
      ) : null}
      <Text style={s.fieldLabel}>Customer / ग्राहक</Text>
      <Text style={s.selectedCustomer}>
        {selectedName ?? 'Select a khata below / नीचे चुनें'}
      </Text>
      {suggested.length ? <Text style={s.caption}>Suggested matches / मिलते-जुलते नाम</Text> : null}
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
              <Text style={[s.customerChipText, selected && s.customerChipTextSelected]}>{customer.displayName}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={s.fieldLabel}>Amount (₹) / राशि</Text>
      <TextInput
        value={amountText}
        onChangeText={onAmountChange}
        placeholder="340"
        keyboardType="decimal-pad"
        style={s.input}
        accessibilityLabel="Amount in rupees"
      />
      <Text style={s.fieldLabel}>Transaction / लेन-देन</Text>
      <View style={s.row}>
        <Pill label="Udhaar / उधार" active={entryType === LedgerEntryType.UDHAAR} onPress={() => onTypeChange(LedgerEntryType.UDHAAR)} />
        <Pill label="Repayment / वापसी" active={entryType === LedgerEntryType.REPAYMENT} onPress={() => onTypeChange(LedgerEntryType.REPAYMENT)} />
      </View>
      <Pressable
        onPress={onConfirm}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        style={[s.actionButton, busy && s.disabled]}
      >
        <Text style={s.actionButtonText}>{busy ? 'Saving… / सेव हो रहा है…' : 'Confirm transaction / पुष्टि करें'}</Text>
      </Pressable>
      {error ? (
        <View style={s.errorBox}>
          <Text style={s.errorText}>{error}</Text>
          {retry ? <Pressable onPress={retry} accessibilityRole="button"><Text style={s.link}>Retry / फिर कोशिश करें</Text></Pressable> : null}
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
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  cardTitle: { color: colors.navy, fontWeight: '800', fontSize: 17 },
  caption: { color: colors.muted, fontSize: 12 },
  transcript: { color: colors.ink, fontSize: 17, lineHeight: 24 },
  warningText: { color: colors.danger, fontWeight: '700' },
  fieldLabel: { color: colors.ink, fontWeight: '700', fontSize: 14, marginTop: 4 },
  selectedCustomer: { color: colors.navy, fontWeight: '700' },
  customerList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  customerChip: { borderWidth: 1, borderColor: colors.line, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8 },
  customerChipSelected: { borderColor: colors.blue, backgroundColor: '#EAF4FB' },
  customerChipText: { color: colors.ink, fontSize: 13 },
  customerChipTextSelected: { color: colors.blue, fontWeight: '700' },
  input: { minHeight: 48, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 12, color: colors.ink },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  pill: { borderRadius: 20, borderColor: colors.line, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  pillTextActive: { color: colors.white },
  actionButton: { minHeight: 48, borderRadius: 12, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  actionButtonText: { color: colors.white, fontWeight: '800', textAlign: 'center' },
  disabled: { opacity: 0.65 },
  errorBox: { borderRadius: 10, backgroundColor: '#FFF1EF', padding: 10, gap: 6 },
  errorText: { color: colors.danger, fontSize: 13, lineHeight: 19 },
  link: { color: colors.blue, fontWeight: '700' },
});
