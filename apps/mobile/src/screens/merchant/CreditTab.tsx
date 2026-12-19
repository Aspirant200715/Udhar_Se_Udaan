import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ShortlistBand, type CreditAssessment, type MerchantCustomer } from '@udaan/shared';
import { api } from '../../api/client';
import { colors } from '../../ui/theme';
import { formatRupees } from './format';

type Shortlist = {
  insights: { stuckPaise: number; lateCustomerCount: number; onTimeSharePct: number };
  items: Array<{ khata: MerchantCustomer; assessment: CreditAssessment }>;
};

const bandLabels: Record<CreditAssessment['band'], string> = {
  [ShortlistBand.STRONG]: 'Strong repayment pattern',
  [ShortlistBand.GOOD]: 'Positive repayment pattern',
  [ShortlistBand.INSUFFICIENT_EVIDENCE]: 'More repayment history needed',
  [ShortlistBand.NOT_SHORTLISTED]: 'Not currently shortlisted',
};

export function CreditTab() {
  const [result, setResult] = useState<Shortlist | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const response = await api<Shortlist>('/v1/intelligence/shortlist');
    if (response.ok) setResult(response.data);
    else setError(response.error.message);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <ScrollView contentContainerStyle={s.content}>
      <View style={s.header}>
        <View style={s.headerText}>
          <Text style={s.heading}>Shop credit / दुकान की साख</Text>
          <Text style={s.subtitle}>Repayment patterns, not a lending decision / भुगतान का इतिहास, ऋण निर्णय नहीं</Text>
        </View>
        <Pressable onPress={() => { void load(); }} accessibilityRole="button" accessibilityLabel="Refresh credit shortlist">
          <Text style={s.link}>Refresh</Text>
        </Pressable>
      </View>
      {loading && !result ? <ActivityIndicator color={colors.blue} /> : null}
      {error ? (
        <View style={s.errorCard}>
          <Text style={s.error}>{error}</Text>
          <Pressable onPress={() => { void load(); }} accessibilityRole="button"><Text style={s.link}>Retry</Text></Pressable>
        </View>
      ) : null}
      {result ? (
        <>
          <View style={s.metrics}>
            <Metric label="Khata outstanding / कुल बकाया" value={formatRupees(result.insights.stuckPaise)} />
            <Metric label="Aged >30 days / ३० दिन से पुराने" value={String(result.insights.lateCustomerCount)} />
            <Metric label="Cleared ≤30d* / ३० दिन में" value={`${result.insights.onTimeSharePct}%`} />
          </View>
          <Text style={s.footnote}>*Within 30 days is an analytics proxy, not an agreed due date. Only confirmed, acknowledged, non-reversed khata activity is used.</Text>
          {result.items.length ? result.items.map(({ khata, assessment }) => (
            <View key={khata.id} style={s.card}>
              <View style={s.customerHeader}>
                <View style={s.customer}>
                  <Text style={s.name}>{khata.displayName}</Text>
                  <Text style={s.muted}>{khata.customerName} · {khata.customerPhone}</Text>
                </View>
                <View style={s.score}>
                  <Text style={s.scoreValue}>
                    {assessment.band === ShortlistBand.INSUFFICIENT_EVIDENCE ? '—' : assessment.score}
                  </Text>
                  <Text style={s.muted}>{assessment.band === ShortlistBand.INSUFFICIENT_EVIDENCE ? 'score withheld' : '/ 100'}</Text>
                </View>
              </View>
              <Text style={s.band}>{bandLabels[assessment.band]}</Text>
              {assessment.reasons.map((reason, index) => (
                <Text key={`${reason.code}-${index}`} style={s.reason}>• {reason.text}</Text>
              ))}
              <Text style={s.version}>Rules {assessment.modelVersion} · {new Date(assessment.createdAt).toLocaleDateString()}</Text>
            </View>
          )) : <Text style={s.empty}>No khata history is available yet.</Text>}
          <Text style={s.disclaimer}>This explainable rules-based shortlist is not an offer or lender decision. It does not determine eligibility or guarantee credit.</Text>
        </>
      ) : null}
    </ScrollView>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.metric}>
      <Text style={s.metricValue}>{value}</Text>
      <Text style={s.metricLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 28 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  headerText: { flex: 1, gap: 5 },
  heading: { color: colors.navy, fontSize: 24, fontWeight: '800' },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  link: { color: colors.blue, fontWeight: '700', padding: 6 },
  metrics: { flexDirection: 'row', gap: 6 },
  metric: { flex: 1, minHeight: 76, borderRadius: 14, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, padding: 8, justifyContent: 'center' },
  metricValue: { color: colors.navy, fontSize: 14, fontWeight: '800' },
  metricLabel: { color: colors.muted, fontSize: 10, marginTop: 4 },
  footnote: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 16, padding: 14, gap: 8 },
  customerHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  customer: { flex: 1, gap: 3 },
  name: { color: colors.ink, fontWeight: '800', fontSize: 16 },
  muted: { color: colors.muted, fontSize: 11 },
  score: { alignItems: 'center', minWidth: 48 },
  scoreValue: { color: colors.navy, fontWeight: '800', fontSize: 18 },
  band: { color: colors.blue, fontWeight: '800', fontSize: 13 },
  reason: { color: colors.ink, fontSize: 12, lineHeight: 18 },
  version: { color: colors.muted, fontSize: 10, marginTop: 2 },
  disclaimer: { color: colors.muted, fontSize: 12, lineHeight: 18, paddingHorizontal: 2 },
  errorCard: { backgroundColor: '#FFF1EF', borderRadius: 12, padding: 12, gap: 4 },
  error: { color: colors.danger, fontSize: 13 },
  empty: { color: colors.muted, textAlign: 'center', padding: 24 },
});
