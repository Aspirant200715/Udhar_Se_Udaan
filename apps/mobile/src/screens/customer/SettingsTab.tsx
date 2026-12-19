import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import type { ConsentRecord } from '@udaan/shared';
import { customerApi } from '../../api/customer';
import { colors } from '../../ui/theme';
import { formatDate } from '../merchant/format';
import { SCOPES } from './ConsentForm';
import { Button, Card, Notice, ui } from './ui';

const scopeTitle = (scope: string) => SCOPES.find((s) => s.scope === scope)?.title ?? scope;

/** Data sharing. Revoking is the first thing here: Settings tab, then Revoke (two taps). */
export function SettingsTab() {
  const [consents, setConsents] = useState<ConsentRecord[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      <Card title="Lender data sharing">
        {!consents && !error ? <ActivityIndicator color={colors.blue} /> : null}
        {consents && active.length === 0 ? <Text style={ui.body}>You are not sharing your khata with any lender.</Text> : null}
        {active.map((c) => (
          <View key={c.id} style={{ gap: 8 }}>
            <Text style={ui.body}>Shared since {formatDate(c.grantedAt)}: {c.scope.map(scopeTitle).join(', ')}.</Text>
            <Button
              testID={`revoke-${c.id}`}
              label={busyId === c.id ? 'Stopping…' : 'Revoke lender access'}
              tone="danger"
              onPress={() => revoke(c.id)}
              disabled={busyId !== null}
            />
            <Text style={ui.caption}>Takes effect immediately. Your Postpaid account, if active, keeps working.</Text>
          </View>
        ))}
        {error ? <Notice text={error} /> : null}
      </Card>
      {past.length ? (
        <Card title="History">
          {past.map((c) => (
            <Text key={c.id} style={ui.caption}>Shared {formatDate(c.grantedAt)} · stopped {formatDate(c.revokedAt)}</Text>
          ))}
        </Card>
      ) : null}
    </ScrollView>
  );
}
