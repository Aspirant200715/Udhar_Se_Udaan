import { createElement, type ComponentProps, type ReactNode } from 'react';

type HostProps = ComponentProps<'div'> & Record<string, unknown>;
const host = (type: string) => (props: HostProps & { children?: ReactNode }) => createElement(type, props, props.children);

export const View = host('View');
export const Text = host('Text');
export const TextInput = host('TextInput');
export const Pressable = host('Pressable');
export const ScrollView = host('ScrollView');
export const ActivityIndicator = host('ActivityIndicator');
const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
export const StyleSheet = { create: <T extends Record<string, unknown>>(styles: T) => styles, flatten };
