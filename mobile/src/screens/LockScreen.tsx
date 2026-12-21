import React, { useEffect, useRef, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  View,
} from 'react-native';
import type { DecisionInfo } from '../enforcement.ts';
import { computeRemainingMs, formatClockTime, formatRemaining } from '../format.ts';
import { BrandEmblem } from './components.tsx';
import { EyeOffIcon, PhoneIcon } from './icons.tsx';
import { brand, radius, spacing, typography } from './styles.ts';

function monotonicNow(): number {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
}

/** Pantalla de pausa dentro de la app. Fuera de ella, la muestra el servicio de accesibilidad. */
export function LockScreen({ decision }: { decision: DecisionInfo }) {
  const anchorRef = useRef({ trustedNow: decision.now, perf: monotonicNow() });
  const [nowTick, setNowTick] = useState(0);
  const [dialError, setDialError] = useState<string | null>(null);

  useEffect(() => {
    anchorRef.current = { trustedNow: decision.now, perf: monotonicNow() };
    setNowTick((n) => n + 1);
  }, [decision.now, decision.lockedUntil]);

  useEffect(() => {
    const timer = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  void nowTick;
  const until = decision.lockedUntil;
  const remainingMs = computeRemainingMs(
    until,
    anchorRef.current.trustedNow,
    anchorRef.current.perf,
    monotonicNow(),
    Date.now(),
  );
  const untilText = formatClockTime(until);
  const countdownText = formatRemaining(remainingMs);
  const topInset = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 28) + 20 : 56;

  async function openDialer(uri: string) {
    setDialError(null);
    try {
      await Linking.openURL(uri);
    } catch {
      setDialError('No se pudo abrir el marcador en este dispositivo.');
    }
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: brand.midnight }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: spacing.xxl,
        paddingTop: topInset,
        paddingBottom: 40,
        gap: spacing.xl,
      }}
    >
      {/* Emblema en halo sutil */}
      <View
        style={{
          width: 112,
          height: 112,
          borderRadius: 56,
          backgroundColor: 'rgba(13, 28, 54, 0.95)',
          borderWidth: 1,
          borderColor: 'rgba(251, 146, 60, 0.32)',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <BrandEmblem dark width={74} />
      </View>

      <View style={{ alignItems: 'center', gap: spacing.md, maxWidth: 340 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderRadius: radius.pill,
            backgroundColor: 'rgba(246, 113, 2, 0.16)',
            borderWidth: 1,
            borderColor: 'rgba(251, 146, 60, 0.4)',
          }}
        >
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: brand.orangeLight }} />
          <Text style={{ color: '#FED7AA', fontSize: 12, fontWeight: '700', letterSpacing: 0.7 }}>
            PAUSA DE CLASE
          </Text>
        </View>

        <Text
          accessibilityRole="header"
          style={{ color: '#FFFFFF', fontSize: 28, fontWeight: '800', textAlign: 'center', letterSpacing: -0.4 }}
        >
          Teléfono en pausa
        </Text>
        <Text
          style={{ color: '#CBD5E1', fontSize: 15, lineHeight: 22, textAlign: 'center' }}
        >
          Tu docente pausó el teléfono durante la clase, dentro del horario que autorizó tu tutor. Volverá a estar libre solo.
        </Text>
      </View>

      {/* Tarjeta de horario confiable */}
      {until !== null && (
        <View
          accessibilityLiveRegion="none"
          style={{
            width: '100%',
            maxWidth: 340,
            backgroundColor: brand.midnightCard,
            borderRadius: radius.xl,
            borderWidth: 1,
            borderColor: '#223A63',
            paddingVertical: spacing.xl,
            paddingHorizontal: spacing.xl,
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Text style={{ color: '#94A3B8', fontSize: 12, fontWeight: '700', letterSpacing: 0.7 }}>
            DISPONIBLE NUEVAMENTE
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 32, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
            Hasta las {untilText}
          </Text>
          <Text style={{ color: brand.orangeLight, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
            {remainingMs === 0 ? countdownText : `Quedan ${countdownText}`}
          </Text>
        </View>
      )}

      {/* Llamadas siempre disponibles */}
      <View style={{ width: '100%', maxWidth: 340, gap: spacing.md }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Llamada de emergencia, marca 911"
          onPress={() => void openDialer('tel:911')}
          android_ripple={{ color: 'rgba(255,255,255,0.22)' }}
          style={({ pressed }) => ({
            minHeight: 54,
            borderRadius: radius.md,
            backgroundColor: brand.emergency,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.lg,
            opacity: pressed ? 0.88 : 1,
          })}
        >
          <PhoneIcon color="#FFFFFF" size={18} />
          <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>
            Llamada de emergencia
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Llamar abriendo el marcador telefónico"
          onPress={() => void openDialer('tel:')}
          android_ripple={{ color: 'rgba(255,255,255,0.14)' }}
          style={({ pressed }) => ({
            minHeight: 52,
            borderRadius: radius.md,
            backgroundColor: brand.midnightMuted,
            borderWidth: 1,
            borderColor: '#3B598C',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.lg,
            opacity: pressed ? 0.86 : 1,
          })}
        >
          <PhoneIcon color="#E2E8F0" size={18} />
          <Text style={{ color: '#F8FAFC', fontSize: 15, fontWeight: '700' }}>
            Llamar (marcador)
          </Text>
        </Pressable>

        {dialError ? (
          <Text accessibilityRole="alert" style={[typography.caption, { color: '#FCA5A5', textAlign: 'center' }]}>
            {dialError}
          </Text>
        ) : (
          <Text style={[typography.caption, { color: '#94A3B8', textAlign: 'center' }]}>
            Llamar siempre funciona durante la pausa.
          </Text>
        )}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 320 }}>
        <EyeOffIcon color="#64748B" size={16} />
        <Text style={[typography.caption, { color: '#94A3B8', textAlign: 'center', flexShrink: 1 }]}>
          Aula Foco no ve tus mensajes, fotos ni pantalla.
        </Text>
      </View>
    </ScrollView>
  );
}
