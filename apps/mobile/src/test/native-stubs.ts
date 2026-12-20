import { createElement } from 'react';

// Node test stand-ins for native modules the components import.
export const getItemAsync = async () => null;
export const setItemAsync = async () => undefined;
export const deleteItemAsync = async () => undefined;
export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
const icon = (name: string) => (props: object) => createElement('Icon', { ...props, name });
export const BookOpen = icon('book'), Camera = icon('camera'), Check = icon('check'), ChevronRight = icon('chevron'), CloudOff = icon('offline'), Mic = icon('mic'),
  RefreshCw = icon('refresh'), Settings = icon('settings'), Sparkles = icon('sparkles'), Square = icon('stop'),
  TrendingUp = icon('trend'), User = icon('user'), Volume2 = icon('volume'), Wallet = icon('wallet'), X = icon('close'),
  Plane = icon('plane'), ShieldCheck = icon('shield'), Store = icon('store');
