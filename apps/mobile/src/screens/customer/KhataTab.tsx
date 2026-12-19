import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../../ui/Text';
import { useI18n } from '../../i18n';
import type { KhataDetailData, MyKhataData } from '@udaan/shared';
import { customerApi } from '../../api/customer';
import { colors } from '../../ui/theme';
import { formatDate, formatRupees } from '../merchant/format';
import { Icon } from '../../ui/Icon';
import { useBack } from '../../ui/useBack';
import { Button, Card, Notice, ui } from './ui';

type Entry = KhataDetailData['entries'][number];

/** Every shop's khata in one place, with history and a way to confirm or dispute each entry. */
export function KhataTab() {
  const { t } = useI18n();
  const [khatas, setKhatas] = useState<MyKhataData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<MyKhataData | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await customerApi.myKhatas();
    if (res.ok) setKhatas(res.data);
    else setError(res.error.message);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useBack(!!open, () => { setOpen(null); void load(); });

  if (open) return <KhataDetailView khata={open} onBack={() => { setOpen(null); void load(); }} />;

  const total = khatas?.reduce((sum, k) => sum + k.outstandingPaise, 0) ?? 0;
  return (
    <ScrollView contentContainerStyle={ui.screen}>
      <View style={{ backgroundColor: colors.navy, borderRadius: 18, padding: 18, gap: 4 }}>
        <Text style={{ color: '#C9D6E6', fontSize: 13 }}>{t('You owe across all shops')}</Text>
        <Text style={{ color: colors.white, fontSize: 30, fontWeight: '700' }}>{formatRupees(total)}</Text>
      </View>
      {error ? <Notice text={error} /> : null}
      {!khatas && !error ? <ActivityIndicator color={colors.blue} /> : null}
      {khatas?.length === 0 ? <Notice tone="info" text={t('No shop has added you to a khata yet.')} /> : null}
      {khatas?.map((k) => (
        <Pressable key={k.merchantCustomerId} onPress={() => setOpen(k)} accessibilityRole="button" style={[ui.card, { flexDirection: 'row', alignItems: 'center' }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={ui.label}>{k.shopName}</Text>
            <Text style={ui.caption}>{t('Last entry {date}', { date: formatDate(k.lastEntryAt) })}</Text>
            {k.pendingAckCount > 0 ? <Text style={[ui.caption, { color: colors.blue, fontWeight: '600' }]}>{t('{count} to check', { count: k.pendingAckCount })}</Text> : null}
          </View>
          <Text style={{ color: colors.navy, fontWeight: '700', fontSize: 16 }}>{formatRupees(k.outstandingPaise)}</Text>
          <Icon name="chevron" size={18} color={colors.muted} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

function KhataDetailView({ khata, onBack }: { khata: MyKhataData; onBack: () => void }) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<KhataDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const res = await customerApi.khata(khata.merchantCustomerId);
    if (res.ok) setDetail(res.data);
    else setError(res.error.message);
  }, [khata.merchantCustomerId]);
  useEffect(() => { void load(); }, [load]);

  const loadMore = async () => {
    if (!detail?.nextCursor) return;
    setLoadingMore(true);
    const res = await customerApi.khata(khata.merchantCustomerId, detail.nextCursor);
    setLoadingMore(false);
    if (res.ok) setDetail({ ...res.data, entries: [...detail.entries, ...res.data.entries] });
    else setError(res.error.message);
  };

  const replaceEntry = (updated: Entry) =>
    setDetail((d) => (d ? { ...d, entries: d.entries.map((e) => (e.id === updated.id ? { ...updated, allocations: e.allocations } : e)) } : d));

  return (
    <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onBack} accessibilityRole="button"><Text style={ui.link}>‹ {t('All shops')}</Text></Pressable>
      <Card title={khata.shopName}>
        <Text style={ui.big}>{formatRupees(detail?.khata.outstandingPaise ?? khata.outstandingPaise)}</Text>
        <Text style={ui.caption}>{t('Check each entry. If one is wrong, dispute it: the shop sees it marked as disputed, and your reason is kept on record.')}</Text>
      </Card>
      {error ? <Notice text={error} /> : null}
      {!detail && !error ? <ActivityIndicator color={colors.blue} /> : null}
      {detail?.entries.length === 0 ? <Notice tone="info" text={t('No entries yet.')} /> : null}
      {detail?.entries.map((entry) => <EntryRow key={entry.id} entry={entry} onUpdated={replaceEntry} />)}
      {detail?.nextCursor ? <Button label={loadingMore ? t('Loading…') : t('Show older entries')} tone="secondary" onPress={loadMore} disabled={loadingMore} /> : null}
    </ScrollView>
  );
}

const TYPE_LABEL: Record<Entry['type'], string> = { UDHAAR: 'Udhaar', REPAYMENT: 'Paid back', ADJUSTMENT: 'Correction' };
const ACK_LABEL: Record<Entry['customerAck'], string> = { PENDING: 'Not checked yet', ACKNOWLEDGED: 'You confirmed', DISPUTED: 'You disputed' };

function EntryRow({ entry, onUpdated }: { entry: Entry; onUpdated: (e: Entry) => void }) {
  const { t } = useI18n();
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reversed = entry.status === 'REVERSED';
  const canAck = entry.status === 'CONFIRMED' && entry.customerAck === 'PENDING';
  const credit = entry.type === 'REPAYMENT' || (entry.type === 'ADJUSTMENT' && entry.direction === 'DECREASE');

  const send = async (ack: 'ACKNOWLEDGED' | 'DISPUTED') => {
    setBusy(true);
    setError(null);
    const res = await customerApi.ack(entry.id, ack, ack === 'DISPUTED' ? reason.trim() : undefined);
    setBusy(false);
    if (res.ok) {
      setDisputing(false);
      onUpdated({ ...entry, ...res.data });
    } else {
      setError(res.error.message);
    }
  };

  return (
    <View style={[ui.card, reversed && { opacity: 0.6 }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={ui.label}>{t(TYPE_LABEL[entry.type])}{reversed ? ` · ${t('cancelled')}` : ''}</Text>
          <Text style={ui.caption}>{formatDate(entry.confirmedAt ?? entry.createdAt)} · {t(ACK_LABEL[entry.customerAck])}</Text>
        </View>
        <Text style={{ fontWeight: '700', fontSize: 16, color: credit ? colors.success : colors.navy }}>
          {credit ? '−' : '+'}{formatRupees(entry.amountPaise)}
        </Text>
      </View>
      {canAck && !disputing ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Button label={t('Correct')} onPress={() => send('ACKNOWLEDGED')} disabled={busy} /></View>
          <View style={{ flex: 1 }}><Button label={t('Dispute')} tone="secondary" onPress={() => setDisputing(true)} disabled={busy} /></View>
        </View>
      ) : null}
      {disputing ? (
        <View style={{ gap: 8 }}>
          <TextInput value={reason} onChangeText={setReason} placeholder={t('What is wrong with this entry?')} maxLength={300} style={ui.input} accessibilityLabel={t('Dispute reason')} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button label={busy ? t('Sending…') : t('Send dispute')} tone="danger" onPress={() => send('DISPUTED')} disabled={busy || !reason.trim()} /></View>
            <View style={{ flex: 1 }}><Button label={t('Cancel')} tone="secondary" onPress={() => setDisputing(false)} disabled={busy} /></View>
          </View>
        </View>
      ) : null}
      {error ? <Notice text={error} /> : null}
    </View>
  );
}
