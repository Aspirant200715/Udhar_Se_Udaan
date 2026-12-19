// One palette for the whole app (and the pitch material).
export const colors = {
  navy: '#0B2545',
  blue: '#0B6FB8',
  blueSoft: '#EAF2FB',
  ink: '#111827',
  muted: '#6B7280',
  line: '#E5E7EB',
  surface: '#F5F7FA',
  white: '#FFFFFF',
  danger: '#B42318',
  dangerSoft: '#FEF3F2',
  success: '#157F3D',
  successSoft: '#ECFDF3',
  warning: '#B54708',
  warningSoft: '#FFFAEB',
};

/** Inter, loaded in App.tsx. Android ignores fontWeight with custom fonts, so each weight is its own family. */
export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
};
