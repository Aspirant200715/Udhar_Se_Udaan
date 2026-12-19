// One palette for the whole app (and the pitch material). Text colours meet WCAG AA on white and surface.
export const colors = {
  navy: '#0B2545',
  navyDeep: '#071A33',
  blue: '#0B6FB8',
  blueDark: '#08528A',
  blueSoft: '#E7F1FA',
  marigold: '#F5A524', // brand accent: the "udaan" moment (offers, active Postpaid)
  marigoldSoft: '#FFF4DC',
  ink: '#0F172A',
  muted: '#475569',
  line: '#E2E8F0',
  surface: '#F3F5F9',
  white: '#FFFFFF',
  danger: '#B42318',
  dangerSoft: '#FEF3F2',
  success: '#127A3A',
  successSoft: '#E9F8EF',
  warning: '#9A4A06',
  warningSoft: '#FFF7E6',
};

/** Plus Jakarta Sans, loaded in App.tsx. Android ignores fontWeight with custom fonts, so each weight is its own family. */
export const fonts = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
};

/** Cards and sheets: a soft lift instead of heavy borders. */
export const shadow = {
  shadowColor: '#0B2545',
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
};
