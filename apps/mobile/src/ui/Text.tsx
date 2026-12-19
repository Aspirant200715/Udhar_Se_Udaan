import type { ComponentProps } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextStyle } from 'react-native';
import { colors, fonts } from './theme';

// Drop-in Text/TextInput that render Inter at the requested weight on every device
// (some Android phones otherwise fall back to a serif system font).
function withFont(style: ComponentProps<typeof RNText>['style']): TextStyle {
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  const w = flat.fontWeight === 'bold' ? 700 : Number(flat.fontWeight) || 400;
  const family = w >= 800 ? fonts.extrabold : w >= 700 ? fonts.bold : w >= 600 ? fonts.semibold : w >= 500 ? fonts.medium : fonts.regular;
  const { fontWeight: _ignored, ...rest } = flat;
  return { color: colors.ink, fontFamily: family, ...rest };
}

export function Text(props: ComponentProps<typeof RNText>) {
  return <RNText {...props} style={withFont(props.style)} />;
}

export function TextInput(props: ComponentProps<typeof RNTextInput>) {
  return <RNTextInput placeholderTextColor={colors.muted} {...props} style={withFont(props.style)} />;
}
