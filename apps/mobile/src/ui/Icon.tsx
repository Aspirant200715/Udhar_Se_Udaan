import {
  BookOpen, Camera, Check, ChevronRight, CloudOff, Mic, Plane, RefreshCw, Settings, ShieldCheck, Sparkles, Square, Store, TrendingUp, User,
  Volume2, Wallet, X,
} from 'lucide-react-native';

// SVG icons, not an icon font: phones with a custom system font (e.g. ColorOS themes) replace icon
// fonts with boxes, but they can't touch SVG paths.
const ICONS = {
  mic: Mic, stop: Square, book: BookOpen, camera: Camera, check: Check, trend: TrendingUp, user: User, wallet: Wallet, settings: Settings,
  sparkles: Sparkles, refresh: RefreshCw, close: X, volume: Volume2, offline: CloudOff, sync: RefreshCw, chevron: ChevronRight,
  plane: Plane, shield: ShieldCheck, store: Store,
};
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22, color, strong = false }: { name: IconName; size?: number; color: string; strong?: boolean }) {
  const Component = ICONS[name];
  return <Component size={size} color={color} strokeWidth={strong ? 2.4 : 1.8} />;
}
