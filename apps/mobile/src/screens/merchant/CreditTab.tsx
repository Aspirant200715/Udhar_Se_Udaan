import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useI18n } from '../../i18n';
import { Text } from '../../ui/Text';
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
  const { t } = useI18n();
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
          <Text style={s.heading}>{t('Credit shortlist')}</Text>
          <Text style={s.subtitle}>{t('Customers who repay well. This is not a lending decision.')}</Text>
        </View>
        <Pressable onPress={() => { void load(); }} accessibilityRole="button" accessibilityLabel={t('Refresh')} hitSlop={10}>
          <Ionicons name="refresh" size={22} color={colors.navy} />
        </Pressable>
      </View>
      {loading && !result ? <ActivityIndicator color={colors.blue} /> : null}
      {error ? (
        <View style={s.errorCard}>
          <Text style={s.error}>{error}</Text>
          <Pressable onPress={() => { void load(); }} accessibilityRole="button"><Text style={s.link}>{t('Retry')}</Text></Pressable>
        </View>
      ) : null}
      {result ? (
        <>
          <View style={s.metrics}>
            <Metric label={t('To collect')} value={formatRupees(result.insights.stuckPaise)} />
            <Metric label={t('Over 30 days')} value={String(result.insights.lateCustomerCount)} />
            <Metric label={t('Cleared in 30 days*')} value={`${result.insights.onTimeSharePct}%`} />
          </View>
          <Text style={s.footnote}>{t('*30 days is a rule of thumb, not an agreed due date. Only entries the customer confirmed are counted.')}</Text>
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
                  <Text style={s.muted}>{assessment.band === ShortlistBand.INSUFFICIENT_EVIDENCE ? t('not enough history') : '/ 100'}</Text>
                </View>
              </View>
              <Text style={s.band}>{t(bandLabels[assessment.band])}</Text>
              {assessment.reasons.map((reason, index) => (
                <Text key={`${reason.code}-${index}`} style={s.reason}>• {reason.text}</Text>
              ))}
              <Text style={s.version}>{t('Rules {version}', { version: assessment.modelVersion })}</Text>
            </View>
          )) : <Text style={s.empty}>{t('No khata history yet.')}</Text>}
          <Text style={s.disclaimer}>{t('This shortlist uses simple, explainable rules. It is not an offer or a lender decision.')}</Text>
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
  heading: { color: colors.navy, fontSize: 22, fontWeight: '700' },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  link: { color: colors.blue, fontWeight: '700', padding: 6 },
  metrics: { flexDirection: 'row', gap: 6 },
  metric: { flex: 1, minHeight: 76, borderRadius: 14, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, padding: 8, justifyContent: 'center' },
  metricValue: { color: colors.navy, fontSize: 16, fontWeight: '700' },
  metricLabel: { color: colors.muted, fontSize: 12, marginTop: 4 },
  footnote: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  customerHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  customer: { flex: 1, gap: 3 },
  name: { color: colors.ink, fontWeight: '700', fontSize: 16 },
  muted: { color: colors.muted, fontSize: 11 },
  score: { alignItems: 'center', minWidth: 48 },
  scoreValue: { color: colors.navy, fontWeight: '700', fontSize: 18 },
  band: { color: colors.blue, fontWeight: '700', fontSize: 13 },
  reason: { color: colors.ink, fontSize: 12, lineHeight: 18 },
  version: { color: colors.muted, fontSize: 10, marginTop: 2 },
  disclaimer: { color: colors.muted, fontSize: 12, lineHeight: 18, paddingHorizontal: 2 },
  errorCard: { backgroundColor: '#FFF1EF', borderRadius: 12, padding: 12, gap: 4 },
  error: { color: colors.danger, fontSize: 13 },
  empty: { color: colors.muted, textAlign: 'center', padding: 24 },
});
