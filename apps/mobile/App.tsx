import { useState } from 'react';
import { Pressable, SafeAreaView, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type { Role } from '@udaan/shared';
import MerchantHome from './src/screens/merchant/MerchantHome';
import CustomerHome from './src/screens/customer/CustomerHome';

// One app, two role-specific experiences. Real login replaces this picker in issue #3.
export default function App() {
  const [role, setRole] = useState<Role | null>(null);
  if (role === 'MERCHANT') return <MerchantHome />;
  if (role === 'CUSTOMER') return <CustomerHome />;
  return (
    <SafeAreaView style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
      <StatusBar style="dark" />
      <Text style={{ fontSize: 28, fontWeight: '800', marginBottom: 24 }}>Udhaar se Udaan</Text>
      {(['MERCHANT', 'CUSTOMER'] as const).map((r) => (
        <Pressable key={r} onPress={() => setRole(r)} style={{ padding: 16, borderRadius: 12, backgroundColor: '#0B6FB8', marginBottom: 12 }}>
          <View><Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>Continue as {r === 'MERCHANT' ? 'shopkeeper' : 'customer'}</Text></View>
        </Pressable>
      ))}
    </SafeAreaView>
  );
}
