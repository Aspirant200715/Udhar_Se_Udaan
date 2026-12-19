import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { colors } from './theme';


/** Top bar below the status bar: title, optional subtitle, optional icon actions. */
export function Header({ title, subtitle, actions }: {
  title: string; subtitle?: string; actions?: Array<{ icon: IconName; label: string; onPress: () => void }>;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.header, { paddingTop: insets.top + 10 }]}>
      <View style={{ flex: 1 }}>
        <Text style={s.title} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={s.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {actions?.map((a) => (
        <Pressable key={a.label} onPress={a.onPress} accessibilityRole="button" accessibilityLabel={a.label} hitSlop={10} style={s.iconButton}>
          <Icon name={a.icon} color={colors.navy} />
        </Pressable>
      ))}
    </View>
  );
}

/** Bottom tabs above the system navigation bar. */
export function TabBar<T extends string>({ tabs, active, onChange }: {
  tabs: Array<{ id: T; label: string; icon: IconName }>; active: T; onChange: (id: T) => void;
}) {
  const insets = useSafeAreaInsets();
  // Hidden while typing, so the keyboard leaves room for the form instead of the tabs.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  if (keyboard) return null;
  return (
    <View style={[s.tabBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {tabs.map((tab) => {
        const on = tab.id === active;
        return (
          <Pressable key={tab.id} onPress={() => onChange(tab.id)} style={s.tab} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={tab.label}>
            <Icon name={tab.icon} color={on ? colors.blue : colors.muted} strong={on} />
            <Text style={[s.tabText, on && s.tabTextActive]} numberOfLines={1}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A screen body that keeps content clear of the header and tab bar. */
export function Screen({ children }: { children: ReactNode }) {
  return <View style={s.screen}>{children}</View>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line },
  title: { fontSize: 18, fontWeight: '700', color: colors.navy },
  subtitle: { fontSize: 13, color: colors.muted, marginTop: 2 },
  iconButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  tabBar: { flexDirection: 'row', backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6 },
  tab: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 4 },
  tabText: { fontSize: 11, color: colors.muted, fontWeight: '500' },
  tabTextActive: { color: colors.blue, fontWeight: '600' },
});
