import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  useFonts, PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { AuthProvider, useAuth } from './src/auth/AuthContext';
import { LanguageProvider, useI18n } from './src/i18n';
import LoginScreen from './src/screens/auth/LoginScreen';
import MerchantHome from './src/screens/merchant/MerchantHome';
import CustomerHome from './src/screens/customer/CustomerHome';
import { Text } from './src/ui/Text';
import { colors } from './src/ui/theme';

// One app, two role-specific experiences. The role comes from the server session, not a picker.
export default function App() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <AuthProvider>
          <StatusBar style="dark" />
          {fontsLoaded ? <Root /> : <Loading />}
        </AuthProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}

function Loading() {
  return <View style={s.center}><ActivityIndicator color={colors.blue} /></View>;
}

function Root() {
  const auth = useAuth();
  const { t } = useI18n();
  if (auth.status === 'loading') return <Loading />;
  if (auth.status === 'signedOut') return <LoginScreen />;
  const { role } = auth.session.user;
  if (role === 'MERCHANT') return <MerchantHome />;
  if (role === 'CUSTOMER') return <CustomerHome />;
  return <View style={s.center}><Text>{t('Admin accounts use the API directly.')}</Text></View>;
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
});
