import React, { useState } from 'react';
import { PermissionsAndroid, Platform, Text, View } from 'react-native';
import { enforcement, type Status } from '../enforcement.ts';
import { getPermissionSummary } from '../format.ts';
import {
  AppButton,
  Badge,
  Banner,
  BrandHeader,
  Card,
  CheckRow,
  ScreenContainer,
  StepProgress,
} from './components.tsx';
import {
  AccessibilityPersonIcon,
  AlertIcon,
  BatteryIcon,
  BellIcon,
  ChevronLeftIcon,
  ClockIcon,
  EyeOffIcon,
  GearIcon,
  PhoneIcon,
  ShieldIcon,
} from './icons.tsx';
import { radius, shared, spacing, typography, useAppTheme } from './styles.ts';

function InfoFeatureRow({
  icon,
  title,
  body,
  iconBg,
  textColor,
  mutedColor,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  iconBg: string;
  textColor: string;
  mutedColor: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          backgroundColor: iconBg,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {icon}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[typography.bodyStrong, { color: textColor }]}>{title}</Text>
        <Text style={[typography.body, { color: mutedColor }]}>{body}</Text>
      </View>
    </View>
  );
}

/**
 * Configuración en 3 pasos: 1) qué hace la app y qué autorizó el tutor; 2) activar el servicio de
 * accesibilidad (con la guía de "ajustes restringidos" de Android 13+ para la instalación directa);
 * 3) notificaciones, excepción de batería y verificación final.
 */
export function OnboardingScreen({
  status,
  initialStep = 1,
  onRefresh,
  onDone,
  onSkipToDashboard,
}: {
  status: Status;
  initialStep?: 1 | 2 | 3;
  onRefresh: () => void;
  onDone: () => void;
  onSkipToDashboard?: () => void;
}) {
  const theme = useAppTheme();
  const [step, setStep] = useState<1 | 2 | 3>(initialStep);
  const [settingsHint, setSettingsHint] = useState<string | null>(null);
  const [notifBlocked, setNotifBlocked] = useState(false);

  const android13 = Platform.OS === 'android' && Number(Platform.Version) >= 33;
  const summary = getPermissionSummary(status);

  function openWithFallback(action: () => boolean, fallbackMessage: string) {
    setSettingsHint(null);
    if (!action()) {
      setSettingsHint(fallbackMessage);
    }
  }

  async function requestNotifications() {
    setSettingsHint(null);
    if (!android13) {
      if (!status.notificationsEnabled) {
        openWithFallback(
          () => enforcement.openAppDetails(),
          'Abrí Ajustes → Aplicaciones → Aula Foco Alumno → Notificaciones y activalas.',
        );
      }
      onRefresh();
      return;
    }
    try {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
        setNotifBlocked(true);
        setSettingsHint('Las notificaciones quedaron bloqueadas en el sistema. Activalas desde Info de la app → Notificaciones.');
      } else if (result === PermissionsAndroid.RESULTS.DENIED) {
        setNotifBlocked(false);
        setSettingsHint('Podés permitir las notificaciones cuando quieras para ver el aviso fijo de protección.');
      } else {
        setNotifBlocked(false);
      }
    } catch {
      setSettingsHint('No pudimos mostrar el permiso de notificaciones. Podés activarlo desde Info de la app.');
    }
    onRefresh();
  }

  const stepMeta = {
    1: {
      title: 'Qué hace Aula Foco',
      subtitle: 'Antes de activar nada, te contamos exactamente cómo funciona y qué respeta tu teléfono.',
    },
    2: {
      title: 'Activar la pantalla de pausa',
      subtitle: 'Solo necesitamos un permiso para mostrar la pausa cuando corresponda durante la clase.',
    },
    3: {
      title: 'Que siga activa durante la clase',
      subtitle: 'Dos ajustes recomendados y uno opcional para que la protección siga activa en clase.',
    },
  }[step];

  return (
    <ScreenContainer theme={theme}>
      <BrandHeader theme={theme} subtitle="Configuración" />
      <StepProgress
        theme={theme}
        current={step}
        total={3}
        onSelectStep={(target) => {
          setSettingsHint(null);
          setStep(target as 1 | 2 | 3);
        }}
      />

      <View style={{ gap: spacing.xs }}>
        <Text style={[typography.display, { color: theme.text }]}>{stepMeta.title}</Text>
        <Text style={[typography.subtitle, { color: theme.textMuted }]}>{stepMeta.subtitle}</Text>
      </View>

      {settingsHint && (
        <Banner
          theme={theme}
          tone="warn"
          title="Revisá este ajuste"
          body={settingsHint}
          icon={<AlertIcon color={theme.tones.warn.dot} size={20} />}
        >
          {notifBlocked && step === 3 && (
            <AppButton
              theme={theme}
              variant="secondary"
              label="Abrir Info de la app"
              icon={<GearIcon color={theme.secondaryText} size={18} />}
              onPress={() =>
                openWithFallback(
                  () => enforcement.openAppDetails(),
                  'Abrí Ajustes → Aplicaciones → Aula Foco Alumno.',
                )
              }
            />
          )}
        </Banner>
      )}

      {step === 1 && (
        <>
          <Card theme={theme}>
            <InfoFeatureRow
              icon={<ShieldIcon color={theme.tones.info.dot} size={20} />}
              iconBg={theme.tones.info.bg}
              textColor={theme.text}
              mutedColor={theme.textMuted}
              title="Solo con dos autorizaciones"
              body="Tu docente puede pausar el teléfono únicamente dentro del horario que tu tutor autorizó con su firma. Si tu tutor se opone, no hay pausa."
            />
            <InfoFeatureRow
              icon={<ClockIcon color={theme.tones.ok.dot} size={20} />}
              iconBg={theme.tones.ok.bg}
              textColor={theme.text}
              mutedColor={theme.textMuted}
              title="Termina sola"
              body="El teléfono vuelve a estar libre a la hora indicada o cuando termina el horario autorizado, aunque no tengas señal."
            />
            <InfoFeatureRow
              icon={<PhoneIcon color={theme.tones.danger.dot} size={20} />}
              iconBg={theme.tones.danger.bg}
              textColor={theme.text}
              mutedColor={theme.textMuted}
              title="Llamar siempre funciona"
              body="Durante la pausa seguís pudiendo usar el marcador y hacer llamadas de emergencia en todo momento."
            />
            <InfoFeatureRow
              icon={<EyeOffIcon color={theme.tones.muted.dot} size={20} />}
              iconBg={theme.tones.muted.bg}
              textColor={theme.text}
              mutedColor={theme.textMuted}
              title="Tu privacidad está cuidada"
              body="No leemos tus mensajes, fotos ni lo que aparece en pantalla. La escuela no guarda tu nombre: solo un código."
            />
          </Card>

          <AppButton
            theme={theme}
            label="Entendido, continuar"
            onPress={() => {
              setSettingsHint(null);
              setStep(2);
            }}
            style={{ minHeight: 54 }}
          />
        </>
      )}

      {step === 2 && (
        <>
          <Card theme={theme}>
            <View style={[shared.rowBetween, { gap: spacing.sm }]}>
              <View style={[shared.row, { gap: spacing.sm, flex: 1, flexShrink: 1 }]}>
                <AccessibilityPersonIcon color={theme.text} size={22} />
                <Text style={[typography.cardTitle, { color: theme.text, flexShrink: 1 }]}>Servicio de accesibilidad</Text>
              </View>
              <Badge
                theme={theme}
                tone={status.accessibilityEnabled ? 'ok' : 'warn'}
                label={status.accessibilityEnabled ? 'Activo' : 'Pendiente'}
              />
            </View>
            <Text style={[typography.body, { color: theme.textMuted }]}>
              En <Text style={{ fontWeight: '700', color: theme.text }}>Ajustes → Accesibilidad → Aula Foco</Text>, activá el interruptor. El servicio solo detecta qué app está abierta; nunca lee el contenido de la pantalla.
            </Text>
            <CheckRow
              theme={theme}
              ok={status.accessibilityEnabled}
              label={status.accessibilityEnabled ? 'Servicio activado correctamente' : 'Falta activar el servicio'}
              detail={status.accessibilityEnabled ? 'Ya podés pasar al último paso.' : 'Cuando lo actives y vuelvas, se actualiza solo.'}
            />
            <AppButton
              theme={theme}
              variant={status.accessibilityEnabled ? 'secondary' : 'primary'}
              label={status.accessibilityEnabled ? 'Revisar Accesibilidad' : 'Abrir Accesibilidad'}
              icon={<GearIcon color={status.accessibilityEnabled ? theme.secondaryText : theme.primaryText} size={18} />}
              onPress={() =>
                openWithFallback(
                  () => enforcement.openAccessibilitySettings(),
                  'Abrí manualmente Ajustes → Accesibilidad → Apps instaladas → Aula Foco.',
                )
              }
            />
          </Card>

          {android13 && !status.accessibilityEnabled && (
            <Banner
              theme={theme}
              tone="warn"
              title="¿El interruptor aparece bloqueado?"
              body="En Android 13 o superior, esto pasa en apps instaladas fuera de Play Store. Seguí estos pasos:"
              icon={<AlertIcon color={theme.tones.warn.dot} size={20} />}
            >
              <View style={{ gap: 8 }}>
                {[
                  '1. Tocá «Abrir Info de la app» abajo.',
                  '2. Abrí el menú ⋮ (arriba a la derecha).',
                  '3. Elegí «Permitir ajustes restringidos».',
                  '4. Volvé a Accesibilidad y activá Aula Foco.',
                ].map((line) => (
                  <View
                    key={line}
                    style={{
                      backgroundColor: theme.isDark ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.75)',
                      borderRadius: radius.sm,
                      paddingHorizontal: spacing.md,
                      paddingVertical: spacing.sm,
                    }}
                  >
                    <Text style={[typography.bodyStrong, { color: theme.text }]}>{line}</Text>
                  </View>
                ))}
              </View>
              <AppButton
                theme={theme}
                variant="secondary"
                label="Abrir Info de la app"
                icon={<GearIcon color={theme.secondaryText} size={18} />}
                onPress={() =>
                  openWithFallback(
                    () => enforcement.openAppDetails(),
                    'Abrí Ajustes → Aplicaciones → Aula Foco Alumno → menú ⋮ → Permitir ajustes restringidos.',
                  )
                }
              />
            </Banner>
          )}

          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <AppButton
              theme={theme}
              variant="secondary"
              label="Volver"
              icon={<ChevronLeftIcon color={theme.secondaryText} size={16} />}
              onPress={() => {
                setSettingsHint(null);
                setStep(1);
              }}
              style={{ flex: 1 }}
            />
            <AppButton
              theme={theme}
              variant="primary"
              label="Siguiente"
              disabled={!status.accessibilityEnabled}
              onPress={() => {
                setSettingsHint(null);
                setStep(3);
              }}
              style={{ flex: 1.6 }}
            />
          </View>

          {onSkipToDashboard && !status.accessibilityEnabled && (
            <AppButton
              theme={theme}
              variant="ghost"
              label="Ver el panel de estado por ahora"
              onPress={onSkipToDashboard}
            />
          )}
        </>
      )}

      {step === 3 && (
        <>
          <Card theme={theme}>
            <View style={[shared.rowBetween, { gap: spacing.sm }]}>
              <View style={[shared.row, { gap: spacing.sm, flex: 1, flexShrink: 1 }]}>
                <BellIcon color={theme.text} size={20} />
                <Text style={[typography.cardTitle, { color: theme.text, flexShrink: 1 }]}>Notificaciones</Text>
              </View>
              <Badge
                theme={theme}
                tone={status.notificationsEnabled ? 'ok' : 'warn'}
                label={status.notificationsEnabled ? 'Permitidas' : 'Recomendado'}
              />
            </View>
            <Text style={[typography.body, { color: theme.textMuted }]}>
              Aula Foco muestra una notificación discreta mientras protege, para que siempre sepas que está activa.
            </Text>
            <AppButton
              theme={theme}
              variant={status.notificationsEnabled ? 'secondary' : 'primary'}
              label={status.notificationsEnabled ? 'Notificaciones permitidas' : 'Permitir notificaciones'}
              disabled={status.notificationsEnabled}
              onPress={() => void requestNotifications()}
            />
          </Card>

          <Card theme={theme}>
            <View style={[shared.rowBetween, { gap: spacing.sm }]}>
              <View style={[shared.row, { gap: spacing.sm, flex: 1, flexShrink: 1 }]}>
                <BatteryIcon color={theme.text} size={22} />
                <Text style={[typography.cardTitle, { color: theme.text, flexShrink: 1 }]}>Batería sin restricción</Text>
              </View>
              <Badge
                theme={theme}
                tone={status.batteryOptimizationIgnored ? 'ok' : 'warn'}
                label={status.batteryOptimizationIgnored ? 'Configurado' : 'Recomendado'}
              />
            </View>
            <Text style={[typography.body, { color: theme.textMuted }]}>
              Evita que el teléfono cierre la app en segundo plano. En equipos Xiaomi o Samsung también conviene desactivar el ahorro extremo para Aula Foco.
            </Text>
            <AppButton
              theme={theme}
              variant={status.batteryOptimizationIgnored ? 'secondary' : 'primary'}
              label={status.batteryOptimizationIgnored ? 'Optimización desactivada' : 'Quitar optimización'}
              disabled={status.batteryOptimizationIgnored}
              onPress={() =>
                openWithFallback(
                  () => enforcement.requestIgnoreBatteryOptimizations(),
                  'Abrí Ajustes → Aplicaciones → Aula Foco Alumno → Batería → Sin restricciones.',
                )
              }
            />
          </Card>

          <Card theme={theme}>
            <View style={[shared.rowBetween, { gap: spacing.sm }]}>
              <View style={[shared.row, { gap: spacing.sm, flex: 1, flexShrink: 1 }]}>
                <ShieldIcon color={theme.text} size={20} />
                <Text style={[typography.cardTitle, { color: theme.text, flexShrink: 1 }]}>
                  Protección contra desinstalación
                </Text>
              </View>
              <Badge
                theme={theme}
                tone={status.deviceAdminEnabled ? 'ok' : 'muted'}
                label={status.deviceAdminEnabled ? 'Activa' : 'Opcional'}
              />
            </View>
            <Text style={[typography.body, { color: theme.textMuted }]}>
              Ajuste voluntario para evitar desinstalar Aula Foco por error durante la clase. No pide permisos para borrar datos, cambiar tu contraseña ni bloquear el teléfono.
            </Text>
            <AppButton
              theme={theme}
              variant="secondary"
              label={status.deviceAdminEnabled ? 'Protección activa' : 'Activar (opcional)'}
              disabled={Boolean(status.deviceAdminEnabled)}
              onPress={() =>
                openWithFallback(
                  () => enforcement.requestDeviceAdmin(),
                  'Abrí Ajustes → Seguridad → Apps de administración del dispositivo → Aula Foco.',
                )
              }
            />
          </Card>

          <Card theme={theme}>
            <View style={[shared.rowBetween, { gap: spacing.sm }]}>
              <Text style={[typography.cardTitle, { color: theme.text, flex: 1, flexShrink: 1 }]}>Verificación final</Text>
              <Badge
                theme={theme}
                tone={summary.allReady ? 'ok' : 'info'}
                label={`${summary.ready} de ${summary.total} listos`}
              />
            </View>
            <View style={{ gap: spacing.md }}>
              <CheckRow theme={theme} ok={status.enrolled} label="Teléfono enrolado en la escuela" />
              <CheckRow theme={theme} ok={status.accessibilityEnabled} label="Servicio de accesibilidad activo" />
              <CheckRow theme={theme} ok={status.notificationsEnabled} label="Notificaciones permitidas" />
              <CheckRow theme={theme} ok={status.batteryOptimizationIgnored} label="Sin optimización de batería" />
            </View>
          </Card>

          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <AppButton
              theme={theme}
              variant="secondary"
              label="Volver"
              icon={<ChevronLeftIcon color={theme.secondaryText} size={16} />}
              onPress={() => {
                setSettingsHint(null);
                setStep(2);
              }}
              style={{ flex: 1 }}
            />
            <AppButton
              theme={theme}
              variant="primary"
              label="Ir al panel"
              onPress={onDone}
              style={{ flex: 1.6 }}
            />
          </View>
        </>
      )}
    </ScreenContainer>
  );
}
