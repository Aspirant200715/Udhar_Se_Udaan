import { createElement } from 'react';

// Node test stand-ins for native modules the components import.
export const getItemAsync = async () => null;
export const setItemAsync = async () => undefined;
export const deleteItemAsync = async () => undefined;
export const Ionicons = (props: { name: string }) => createElement('Icon', props);
export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
