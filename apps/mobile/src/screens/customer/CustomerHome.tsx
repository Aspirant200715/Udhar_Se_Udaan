import { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { useI18n } from '../../i18n';
import { Header, TabBar } from '../../ui/Chrome';
import { useBack } from '../../ui/useBack';
import { colors } from '../../ui/theme';
import { CreditTab } from './CreditTab';
import { KhataTab } from './KhataTab';
import { SettingsTab } from './SettingsTab';
import { WalletTab } from './WalletTab';

// Owner: @Aspirant200715 · Issue #14
type Tab = 'Khata' | 'Credit' | 'Wallet' | 'Settings';

export default function CustomerHome() {
  const auth = useAuth();
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('Khata');
  useBack(tab !== 'Khata', () => setTab('Khata'));
  if (auth.status !== 'signedIn') return null;
  const { user } = auth.session;

  // Each tab mounts fresh when opened, so it always shows the server's current state.
  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Header title={t('Hi, {name}', { name: user.name.split(' ')[0] ?? user.name })} subtitle={t('Udhaar se Udaan')} initial={user.name} />
      <View style={s.body}>
        {tab === 'Khata' ? <KhataTab /> : null}
        {tab === 'Credit' ? <CreditTab user={user} onOpenWallet={() => setTab('Wallet')} /> : null}
        {tab === 'Wallet' ? <WalletTab ownerUserId={user.id} onOpenCredit={() => setTab('Credit')} /> : null}
        {tab === 'Settings' ? <SettingsTab onLogout={() => { void auth.signOut(); }} /> : null}
      </View>
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'Khata', label: t('Khata'), icon: 'book' },
          { id: 'Credit', label: t('Credit'), icon: 'sparkles' },
          { id: 'Wallet', label: t('Wallet'), icon: 'wallet' },
          { id: 'Settings', label: t('Settings'), icon: 'settings' },
        ]}
      />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  body: { flex: 1 },
});
