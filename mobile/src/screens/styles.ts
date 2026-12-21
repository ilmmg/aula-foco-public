import { useMemo } from 'react';
import { Platform, StatusBar, StyleSheet, useColorScheme } from 'react-native';
import type { Tone } from '../format.ts';

export const brand = {
  navy: '#011F54',
  navyMid: '#0B3070',
  navySoft: '#EBF0F8',
  orange: '#F67102',
  orangeLight: '#FB923C',
  orangeDisplayLight: '#C24E00', // 4.79:1 on #FFFFFF
  orangeTextLight: '#B84F00', // 5.05:1 on #FFFFFF
  midnight: '#061124',
  midnightCard: '#0D1C36',
  midnightMuted: '#15284A',
  midnightBorder: '#1F355C',
  midnightBorderStrong: '#314E80',
  emergency: '#DC2626',
  emergencyDark: '#B91C1C',
} as const;

export interface ToneColors {
  readonly bg: string;
  readonly border: string;
  readonly text: string;
  readonly dot: string;
}

export interface AppTheme {
  readonly isDark: boolean;
  readonly bg: string;
  readonly surface: string;
  readonly surfaceMuted: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly text: string;
  readonly textMuted: string;
  readonly textSubtle: string;
  readonly primary: string;
  readonly primaryPressed: string;
  readonly primaryText: string;
  readonly secondaryBg: string;
  readonly secondaryBorder: string;
  readonly secondaryText: string;
  readonly wordmarkAula: string;
  readonly wordmarkFoco: string;
  readonly accent: string;
  readonly shadowColor: string;
  readonly tones: Record<Tone, ToneColors>;
}

export const lightTheme: AppTheme = {
  isDark: false,
  bg: '#F4F6FA',
  surface: '#FFFFFF',
  surfaceMuted: '#EEF2F8',
  border: '#DCE3EE',
  borderStrong: '#B8C5D9',
  text: '#0B1A33',
  textMuted: '#475569',
  textSubtle: '#58687D',
  primary: brand.navy,
  primaryPressed: brand.navyMid,
  primaryText: '#FFFFFF',
  secondaryBg: '#EBF0F8',
  secondaryBorder: '#C7D6EA',
  secondaryText: brand.navy,
  wordmarkAula: brand.navy,
  wordmarkFoco: brand.orangeDisplayLight,
  accent: brand.orange,
  shadowColor: '#011F54',
  tones: {
    ok: { bg: '#ECFDF5', border: '#A7F3D0', text: '#047857', dot: '#059669' },
    info: { bg: '#EBF0F8', border: '#C3D3EA', text: brand.navy, dot: '#1D4ED8' },
    warn: { bg: '#FFFBEB', border: '#FCD34D', text: '#92400E', dot: '#D97706' },
    danger: { bg: '#FEF2F2', border: '#FECACA', text: '#B91C1C', dot: '#DC2626' },
    muted: { bg: '#F1F5F9', border: '#CBD5E1', text: '#475569', dot: '#64748B' },
  },
};

export const darkTheme: AppTheme = {
  isDark: true,
  bg: brand.midnight,
  surface: brand.midnightCard,
  surfaceMuted: brand.midnightMuted,
  border: brand.midnightBorder,
  borderStrong: brand.midnightBorderStrong,
  text: '#F8FAFC',
  textMuted: '#CBD5E1',
  textSubtle: '#94A3B8',
  primary: brand.orangeLight,
  primaryPressed: '#FDBA74',
  primaryText: brand.midnight, // 8.33:1 contrast
  secondaryBg: '#15284A',
  secondaryBorder: '#2C4775',
  secondaryText: '#F8FAFC',
  wordmarkAula: '#F8FAFC',
  wordmarkFoco: brand.orangeLight,
  accent: brand.orangeLight,
  shadowColor: '#000000',
  tones: {
    ok: { bg: '#06281E', border: '#0D5C43', text: '#6EE7B7', dot: '#34D399' },
    info: { bg: '#102447', border: '#24467D', text: '#BFDBFE', dot: '#60A5FA' },
    warn: { bg: '#291B05', border: '#6E470B', text: '#FCD34D', dot: '#FBBF24' },
    danger: { bg: '#2E0C10', border: '#7F1D1D', text: '#FCA5A5', dot: '#F87171' },
    muted: { bg: '#15284A', border: '#2C4775', text: '#CBD5E1', dot: '#94A3B8' },
  },
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radius = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 22,
  pill: 999,
} as const;

export const typography = {
  display: { fontSize: 28, fontWeight: '800' as const, lineHeight: 34, letterSpacing: -0.5 },
  title: { fontSize: 24, fontWeight: '700' as const, lineHeight: 30, letterSpacing: -0.3 },
  heading: { fontSize: 18, fontWeight: '700' as const, lineHeight: 24, letterSpacing: -0.1 },
  cardTitle: { fontSize: 16, fontWeight: '700' as const, lineHeight: 22 },
  subtitle: { fontSize: 15, fontWeight: '400' as const, lineHeight: 22 },
  body: { fontSize: 14, fontWeight: '400' as const, lineHeight: 21 },
  bodyStrong: { fontSize: 14, fontWeight: '600' as const, lineHeight: 20 },
  label: { fontSize: 12, fontWeight: '700' as const, lineHeight: 16, letterSpacing: 0.7 },
  caption: { fontSize: 12, fontWeight: '500' as const, lineHeight: 17 },
  mono: { fontFamily: 'monospace', fontSize: 12, lineHeight: 18 },
};

export function useAppTheme(): AppTheme {
  const scheme = useColorScheme();
  return useMemo(() => (scheme === 'dark' ? darkTheme : lightTheme), [scheme]);
}

export function getTopInset(): number {
  if (Platform.OS === 'android') {
    return (StatusBar.currentHeight ?? 28) + 12;
  }
  return 52;
}

export const shared = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  center: { alignItems: 'center', justifyContent: 'center' },
  cardShadow: Platform.select({
    android: { elevation: 2 },
    default: {
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.06,
      shadowRadius: 14,
    },
  }) ?? {},
});
