import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import type { ConsentRecord } from '@udaan/shared';
import { customerApi } from '../../api/customer';
import { LANGS, useI18n } from '../../i18n';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';
import { formatDate } from '../merchant/format';
import { SCOPES } from './ConsentForm';
import { Button, Card, Notice, ui } from './ui';

/** Data sharing first: Settings tab, then Revoke (two taps). Then language and logout. */
export function SettingsTab({ onLogout }: { onLogout: () => void }) {
  const { t, lang, setLang } = useI18n();
  const [consents, setConsents] = useState<ConsentRecord[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scopeTitle = (scope: string) => t(SCOPES.find((s) => s.scope === scope)?.title ?? scope);

  const load = useCallback(async () => {
    const res = await customerApi.consents();
    if (res.ok) setConsents(res.data);
    else setError(res.error.message);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const revoke = async (id: string) => {
    setBusyId(id);
    setError(null);
    const res = await customerApi.revokeConsent(id);
    setBusyId(null);
    if (res.ok) setConsents((list) => list?.map((c) => (c.id === id ? res.data : c)) ?? null);
    else setError(res.error.message);
  };

  const active = consents?.filter((c) => c.status === 'GRANTED') ?? [];
  const past = consents?.filter((c) => c.status !== 'GRANTED') ?? [];
  return (
    <ScrollView contentContainerStyle={ui.screen}>
      <Card title={t('Lender data sharing')}>
        {!consents && !error ? <ActivityIndicator color={colors.blue} /> : null}
        {consents && active.length === 0 ? <Text style={ui.body}>{t('You are not sharing your khata with any lender.')}</Text> : null}
        {active.map((c) => (
          <View key={c.id} style={{ gap: 8 }}>
            <Text style={ui.body}>{t('Shared since {date}: {scopes}.', { date: formatDate(c.grantedAt), scopes: c.scope.map(scopeTitle).join(', ') })}</Text>
            <Button
              testID={`revoke-${c.id}`}
              label={busyId === c.id ? t('Stopping…') : t('Revoke lender access')}
              tone="danger"
              onPress={() => revoke(c.id)}
              disabled={busyId !== null}
            />
            <Text style={ui.caption}>{t('Takes effect immediately. Your Postpaid account, if active, keeps working.')}</Text>
          </View>
        ))}
        {error ? <Notice text={error} /> : null}
      </Card>
      {past.length ? (
        <Card title={t('Sharing history')}>
          {past.map((c) => (
            <Text key={c.id} style={ui.caption}>{t('Shared {from}, stopped {to}', { from: formatDate(c.grantedAt), to: formatDate(c.revokedAt) })}</Text>
          ))}
        </Card>
      ) : null}
      <Card title={t('App language')}>
        <View style={ui.pills}>
          {LANGS.map((l) => (
            <Pressable key={l.code} onPress={() => setLang(l.code)} accessibilityRole="button" accessibilityState={{ selected: lang === l.code }} style={[ui.pill, lang === l.code && ui.pillActive]}>
              <Text style={[ui.pillText, lang === l.code && ui.pillTextActive]}>{l.label}</Text>
            </Pressable>
          ))}
        </View>
      </Card>
      <Button label={t('Log out')} tone="secondary" onPress={onLogout} />
    </ScrollView>
  );
}
