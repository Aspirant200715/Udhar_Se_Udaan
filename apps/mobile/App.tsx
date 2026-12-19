import { ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from './src/auth/AuthContext';
import LoginScreen from './src/screens/auth/LoginScreen';
import MerchantHome from './src/screens/merchant/MerchantHome';
import CustomerHome from './src/screens/customer/CustomerHome';
import { colors } from './src/ui/theme';

// One app, two role-specific experiences. The role comes from the server session, not a picker.
export default function App() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <Root />
    </AuthProvider>
  );
}

function Root() {
  const auth = useAuth();
  if (auth.status === 'loading') {
    return (
      <View style={s.center}>
        <ActivityIndicator color={colors.blue} />
      </View>
    );
  }
  if (auth.status === 'signedOut') return <LoginScreen />;

  const { user } = auth.session;
  return (
    <SafeAreaView style={s.screen}>
      <View style={s.header}>
        <Text style={s.name} numberOfLines={1}>
          {user.name}
        </Text>
        <Pressable onPress={auth.signOut} accessibilityRole="button" hitSlop={8}>
          <Text style={s.logout}>Log out</Text>
        </Pressable>
      </View>
      {user.role === 'MERCHANT' ? <MerchantHome /> : user.role === 'CUSTOMER' ? <CustomerHome /> : (
        <View style={s.center}>
          <Text>Admin accounts use the API directly.</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.white },
  name: { fontSize: 17, fontWeight: '700', color: colors.navy, flex: 1, marginRight: 12 },
  logout: { color: colors.blue, fontWeight: '600' },
});
