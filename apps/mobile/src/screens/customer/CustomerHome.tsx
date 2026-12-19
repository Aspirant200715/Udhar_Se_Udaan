import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { colors } from '../../ui/theme';
import { CreditTab } from './CreditTab';
import { KhataTab } from './KhataTab';
import { SettingsTab } from './SettingsTab';
import { WalletTab } from './WalletTab';

// Owner: @Aspirant200715 · Issue #14
type Tab = 'Khata' | 'Credit' | 'Wallet' | 'Settings';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'Khata', label: 'Khata · खाता' },
  { id: 'Credit', label: 'Credit' },
  { id: 'Wallet', label: 'Wallet' },
  { id: 'Settings', label: 'Settings' },
];

export default function CustomerHome() {
  const auth = useAuth();
  const [tab, setTab] = useState<Tab>('Khata');
  if (auth.status !== 'signedIn') return null;
  const { user } = auth.session;

  // Each tab mounts fresh when opened, so it always shows the server's current state.
  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.body}>
        {tab === 'Khata' ? <KhataTab /> : null}
        {tab === 'Credit' ? <CreditTab user={user} onOpenWallet={() => setTab('Wallet')} /> : null}
        {tab === 'Wallet' ? <WalletTab ownerUserId={user.id} onOpenCredit={() => setTab('Credit')} /> : null}
        {tab === 'Settings' ? <SettingsTab /> : null}
      </View>
      <View style={s.tabBar}>
        {TABS.map((item) => (
          <Pressable key={item.id} onPress={() => setTab(item.id)} style={s.tabButton} accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }}>
            <Text style={[s.tabText, tab === item.id && s.tabTextActive]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  body: { flex: 1 },
  tabBar: { minHeight: 58, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line, flexDirection: 'row', paddingBottom: Platform.OS === 'ios' ? 8 : 0 },
  tabButton: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 10 },
  tabText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: colors.blue, fontWeight: '800' },
});
