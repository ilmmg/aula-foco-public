import React from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
  type ImageSourcePropType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { Tone } from '../format.ts';
import { brand, getTopInset, radius, shared, spacing, typography, type AppTheme } from './styles.ts';
import { CheckIcon } from './icons.tsx';

const emblemLight = require('../../assets/logo-emblem-light.png') as ImageSourcePropType;
const emblemDark = require('../../assets/logo-emblem-dark.png') as ImageSourcePropType;

export function BrandEmblem({ dark, width = 56 }: { dark: boolean; width?: number }) {
  // Relación de aspecto del emblema recortado y con margen (320 × 197).
  const height = Math.round(width * (197 / 320));
  return (
    <Image
      source={dark ? emblemDark : emblemLight}
      style={{ width, height }}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
      importantForAccessibility="no"
    />
  );
}

export function BrandHeader({
  theme,
  subtitle = 'App del Alumno',
  right,
}: {
  theme: AppTheme;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  return (
    <View style={[shared.rowBetween, { gap: spacing.md }]}>
      <View style={[shared.row, { gap: spacing.md, flex: 1 }]}>
        <View
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            backgroundColor: theme.isDark ? '#102447' : '#FFFFFF',
            borderWidth: 1,
            borderColor: theme.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <BrandEmblem dark={theme.isDark} width={38} />
        </View>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '800', letterSpacing: -0.4, lineHeight: 26 }}>
            <Text style={{ color: theme.wordmarkAula }}>Aula </Text>
            <Text style={{ color: theme.wordmarkFoco }}>Foco</Text>
          </Text>
          <Text style={[typography.caption, { color: theme.textSubtle }]}>{subtitle}</Text>
        </View>
      </View>
      {right}
    </View>
  );
}

export function ScreenContainer({
  theme,
  children,
  refreshing,
  onRefresh,
}: {
  theme: AppTheme;
  children: React.ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  return (
    <ScrollView
      style={[shared.flex, { backgroundColor: theme.bg }]}
      contentContainerStyle={{
        paddingHorizontal: spacing.xl,
        paddingTop: getTopInset(),
        paddingBottom: 40,
        gap: spacing.lg,
      }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={Boolean(refreshing)}
            onRefresh={onRefresh}
            tintColor={theme.primary}
            colors={[brand.navy, brand.orange]}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  );
}

export function Card({
  theme,
  children,
  style,
}: {
  theme: AppTheme;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          backgroundColor: theme.surface,
          borderRadius: radius.lg,
          padding: spacing.lg + 2,
          borderWidth: 1,
          borderColor: theme.border,
          gap: spacing.md,
          shadowColor: theme.shadowColor,
        },
        shared.cardShadow,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Badge({ theme, label, tone = 'info' }: { theme: AppTheme; label: string; tone?: Tone }) {
  const c = theme.tones[tone];
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: radius.pill,
        backgroundColor: c.bg,
        borderWidth: 1,
        borderColor: c.border,
      }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.dot }} />
      <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '700', color: c.text }}>{label}</Text>
    </View>
  );
}

export function Banner({
  theme,
  tone,
  title,
  body,
  icon,
  children,
}: {
  theme: AppTheme;
  tone: Tone;
  title: string;
  body: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const c = theme.tones[tone];
  return (
    <View
      accessibilityRole={tone === 'danger' || tone === 'warn' ? 'alert' : 'summary'}
      accessibilityLiveRegion={tone === 'danger' ? 'polite' : 'none'}
      style={{
        backgroundColor: c.bg,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: radius.lg,
        padding: spacing.lg,
        gap: spacing.md,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
        {icon && <View style={{ marginTop: 2 }}>{icon}</View>}
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[typography.cardTitle, { color: c.text }]}>{title}</Text>
          <Text style={[typography.body, { color: theme.isDark ? '#E2E8F0' : theme.text }]}>{body}</Text>
        </View>
      </View>
      {children}
    </View>
  );
}

export function AppButton({
  theme,
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  icon,
  accessibilityHint,
  style,
}: {
  theme: AppTheme;
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const isDisabled = disabled || loading;

  const palette = (() => {
    switch (variant) {
      case 'secondary':
        return { bg: theme.secondaryBg, border: theme.secondaryBorder, fg: theme.secondaryText, borderWidth: 1 };
      case 'ghost':
        return { bg: 'transparent', border: 'transparent', fg: theme.textMuted, borderWidth: 0 };
      case 'danger':
        return { bg: brand.emergency, border: brand.emergency, fg: '#FFFFFF', borderWidth: 0 };
      case 'primary':
      default:
        return { bg: theme.primary, border: theme.primary, fg: theme.primaryText, borderWidth: 0 };
    }
  })();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      android_ripple={{ color: variant === 'primary' || variant === 'danger' ? 'rgba(255,255,255,0.2)' : 'rgba(1,31,84,0.1)' }}
      style={({ pressed }) => [
        {
          minHeight: 48,
          borderRadius: radius.md,
          paddingVertical: 13,
          paddingHorizontal: spacing.lg,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderWidth: palette.borderWidth,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.sm,
          opacity: isDisabled ? 0.45 : pressed ? 0.88 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : (
        icon
      )}
      <Text style={{ color: palette.fg, fontSize: 15, fontWeight: '700', textAlign: 'center', flexShrink: 1 }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function CheckRow({
  theme,
  ok,
  label,
  detail,
}: {
  theme: AppTheme;
  ok: boolean;
  label: string;
  detail?: string;
}) {
  const tone = ok ? theme.tones.ok : theme.tones.warn;
  return (
    <View
      accessibilityState={{ checked: ok }}
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: tone.bg,
          borderWidth: 1,
          borderColor: tone.border,
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 1,
        }}
      >
        {ok ? (
          <CheckIcon color={tone.dot} size={14} />
        ) : (
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone.dot }} />
        )}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[typography.bodyStrong, { color: theme.text }]}>{label}</Text>
        {detail && <Text style={[typography.caption, { color: theme.textSubtle }]}>{detail}</Text>}
      </View>
    </View>
  );
}

export function InfoRow({
  theme,
  label,
  value,
  mono = false,
}: {
  theme: AppTheme;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={[typography.caption, { color: theme.textSubtle }]}>{label}</Text>
      <Text
        selectable
        style={[
          mono ? typography.mono : typography.bodyStrong,
          { color: theme.text },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

export function StepProgress({
  theme,
  current,
  total,
  onSelectStep,
}: {
  theme: AppTheme;
  current: number;
  total: number;
  onSelectStep?: (step: number) => void;
}) {
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={shared.rowBetween}>
        <Text style={[typography.label, { color: theme.isDark ? brand.orangeLight : brand.orangeTextLight }]}>
          PASO {current} DE {total}
        </Text>
        <Text style={[typography.caption, { color: theme.textSubtle }]}>Configuración inicial</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }} accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: total, now: current }}>
        {Array.from({ length: total }, (_, idx) => {
          const stepNum = idx + 1;
          const active = stepNum === current;
          const done = stepNum < current;
          const canTap = done && Boolean(onSelectStep);
          return (
            <Pressable
              key={stepNum}
              disabled={!canTap}
              onPress={() => onSelectStep?.(stepNum)}
              accessibilityRole={canTap ? 'button' : 'none'}
              accessibilityLabel={`Paso ${stepNum}`}
              style={{
                flex: 1,
                height: 6,
                borderRadius: radius.pill,
                backgroundColor: active
                  ? brand.orange
                  : done
                    ? theme.isDark
                      ? '#34D399'
                      : brand.navy
                    : theme.border,
              }}
            />
          );
        })}
      </View>
    </View>
  );
}
