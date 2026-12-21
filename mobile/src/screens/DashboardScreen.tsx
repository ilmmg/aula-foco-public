import React, { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { enforcement, REASON_TEXT, REASON_TITLE, type Status } from '../enforcement.ts';
import {
  formatClockTime,
  getConnectionMeta,
  getPermissionSummary,
  getTimeQualityMeta,
  PROTECTION_DISABLED_TEXT,
  shortId,
} from '../format.ts';
import {
  AppButton,
  Badge,
  Banner,
  BrandHeader,
  Card,
  CheckRow,
  InfoRow,
  ScreenContainer,
} from './components.tsx';
import {
  AlertIcon,
  ClockIcon,
  EyeOffIcon,
  GearIcon,
  LockIcon,
  QrIcon,
  RefreshIcon,
  ShieldIcon,
} from './icons.tsx';
import { radius, shared, spacing, typography, useAppTheme } from './styles.ts';

export function DashboardScreen({
  status,
  refreshing = false,
  onRefresh,
  onReenroll,
  onOpenOnboarding,
}: {
  status: Status;
  refreshing?: boolean;
  onRefresh: () => void;
  onReenroll: () => void;
  onOpenOnboarding: () => void;
}) {
  const theme = useAppTheme();
  const [actionHint, setActionHint] = useState<string | null>(null);
  const d = status.decision;
  const android13 = Platform.OS === 'android' && Number(Platform.Version) >= 33;
  const timeMeta = d ? getTimeQualityMeta(d.quality) : getTimeQualityMeta('none');
  const connMeta = getConnectionMeta(status.revoked ? 'revoked' : status.connection?.state);
  const lastSyncText = status.connection?.lastSyncAt ? formatClockTime(status.connection.lastSyncAt) : '';
  const lastAckText = status.connection?.lastAckAt ? formatClockTime(status.connection.lastAckAt) : '';
  const summary = getPermissionSummary(status);

  const heroTone = status.revoked
    ? 'danger'
    : !status.accessibilityEnabled
      ? 'warn'
      : d?.locked
        ? 'info'
        : d?.reason === 'NO_TRUSTED_TIME'
          ? 'warn'
          : 'ok';

  const heroBadge = status.revoked
    ? 'Sin vínculo'
    : !status.accessibilityEnabled
      ? 'Protección pausada'
      : d?.locked
        ? 'Pausa activa'
        : d?.reason === 'NO_TRUSTED_TIME'
          ? 'Sincronizando'
          : 'Libre';

  const heroTitle = status.revoked
    ? 'Teléfono desvinculado'
    : !status.accessibilityEnabled
      ? 'Accesibilidad desactivada'
      : d
        ? REASON_TITLE[d.reason]
        : 'Calculando estado…';

  const revokedLockUntil =
    status.revoked && d?.locked && d.lockedUntil !== null ? formatClockTime(d.lockedUntil) : '';

  const heroDescription = status.revoked
    ? revokedLockUntil
      ? `La escuela enroló otro teléfono para este alumno. La pausa local ya recibida sigue vigente hasta las ${revokedLockUntil} y terminará sola; este teléfono no recibirá nuevas órdenes hasta volver a enrolarse.`
      : status.revoked && d?.locked
        ? 'La escuela enroló otro teléfono para este alumno. La pausa local ya recibida terminará sola al vencer su ventana; no recibirá nuevas órdenes hasta volver a enrolarse.'
        : 'La escuela enroló otro teléfono para este alumno. Pedí un QR nuevo si querés volver a vincular este dispositivo.'
    : !status.accessibilityEnabled && d?.locked
      ? 'Hay una orden de pausa vigente, pero no puede mostrarse porque el servicio de accesibilidad está apagado. Tu docente ve este estado.'
      : d
        ? REASON_TEXT[d.reason]
        : 'Consultando la última decisión local de Aula Foco.';

  const nextChangeTime =
    d && d.nextChangeAt !== null && !status.revoked
      ? formatClockTime(d.nextChangeAt)
      : '';

  const lockedUntilTime =
    d && d.locked && d.lockedUntil !== null && !status.revoked
      ? formatClockTime(d.lockedUntil)
      : '';

  function openSettings(fn: () => boolean, fallback: string) {
    setActionHint(null);
    if (!fn()) setActionHint(fallback);
  }

  return (
    <ScreenContainer theme={theme} refreshing={refreshing} onRefresh={onRefresh}>
      <BrandHeader
        theme={theme}
        subtitle="Panel del alumno"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Actualizar estado"
            onPress={onRefresh}
            style={({ pressed }) => ({
              width: 48,
              height: 48,
              borderRadius: radius.md,
              backgroundColor: theme.surface,
              borderWidth: 1,
              borderColor: theme.border,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <RefreshIcon color={theme.text} size={18} />
          </Pressable>
        }
      />

      {actionHint && (
        <Banner
          theme={theme}
          tone="warn"
          title="No pudimos abrir los ajustes"
          body={actionHint}
          icon={<AlertIcon color={theme.tones.warn.dot} size={20} />}
        />
      )}

      {status.revoked && (
        <Banner
          theme={theme}
          tone="danger"
          title="Este teléfono ya no está enrolado"
          body={
            d?.locked
              ? `La escuela enroló otro teléfono para vos. Si había una pausa local en curso${revokedLockUntil ? ` (hasta las ${revokedLockUntil})` : ''}, sigue vigente hasta que termine sola, pero ya no llegarán nuevas órdenes. Pedí un QR nuevo para volver a vincular este dispositivo.`
              : 'La escuela enroló otro teléfono para vos. Para volver a usar este dispositivo, pedí un código QR nuevo.'
          }
          icon={<AlertIcon color={theme.tones.danger.dot} size={20} />}
        >
          <AppButton
            theme={theme}
            variant="danger"
            label="Escanear un QR nuevo"
            icon={<QrIcon color="#FFFFFF" size={18} />}
            onPress={onReenroll}
          />
        </Banner>
      )}

      {!status.revoked && !status.accessibilityEnabled && (
        <Banner
          theme={theme}
          tone="warn"
          title="La pausa está desactivada"
          body="El servicio de accesibilidad está apagado. Tu docente ve este aviso en su panel."
          icon={<AlertIcon color={theme.tones.warn.dot} size={20} />}
        >
          <View style={{ gap: spacing.sm }}>
            <AppButton
              theme={theme}
              variant="primary"
              label="Activar accesibilidad"
              icon={<GearIcon color={theme.primaryText} size={18} />}
              onPress={() =>
                openSettings(
                  () => enforcement.openAccessibilitySettings(),
                  'Abrí manualmente Ajustes → Accesibilidad → Aula Foco.',
                )
              }
            />
            {android13 && (
              <AppButton
                theme={theme}
                variant="secondary"
                label="Permitir ajustes restringidos"
                onPress={() =>
                  openSettings(
                    () => enforcement.openAppDetails(),
                    'Abrí Ajustes → Aplicaciones → Aula Foco Alumno → menú ⋮ → Permitir ajustes restringidos.',
                  )
                }
              />
            )}
          </View>
        </Banner>
      )}

      {!status.revoked && status.protectionDisabled === true && (
        <Banner
          theme={theme}
          tone="warn"
          title="Protección desactivada"
          body={PROTECTION_DISABLED_TEXT}
          icon={<AlertIcon color={theme.tones.warn.dot} size={20} />}
        >
          <AppButton
            theme={theme}
            variant="primary"
            label="Reactivar protección"
            icon={<ShieldIcon color={theme.primaryText} size={18} />}
            onPress={() =>
              openSettings(
                () => enforcement.requestDeviceAdmin(),
                'Abrí Ajustes → Seguridad → Apps de administración del dispositivo → Aula Foco.',
              )
            }
          />
        </Banner>
      )}

      {/* Tarjeta principal de estado */}
      <Card
        theme={theme}
        style={{
          padding: spacing.xl,
          borderColor: theme.tones[heroTone].border,
        }}
      >
        <View style={shared.rowBetween}>
          <Badge theme={theme} tone={heroTone} label={heroBadge} />
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              backgroundColor: theme.tones[heroTone].bg,
              borderWidth: 1,
              borderColor: theme.tones[heroTone].border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {status.revoked || !status.accessibilityEnabled ? (
              <AlertIcon color={theme.tones[heroTone].dot} size={22} />
            ) : d?.locked ? (
              <LockIcon color={theme.tones[heroTone].dot} size={22} />
            ) : (
              <ShieldIcon color={theme.tones[heroTone].dot} size={22} />
            )}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[typography.display, { color: theme.text }]}>{heroTitle}</Text>
          <Text style={[typography.subtitle, { color: theme.textMuted }]}>{heroDescription}</Text>
        </View>

        {(lockedUntilTime || (nextChangeTime && d?.reason === 'SESSION_PENDING')) && (
          <View
            style={[
              shared.row,
              {
                gap: spacing.sm,
                paddingVertical: spacing.sm + 2,
                paddingHorizontal: spacing.md,
                borderRadius: radius.sm,
                backgroundColor: theme.surfaceMuted,
              },
            ]}
          >
            <ClockIcon color={theme.text} size={18} />
            <Text style={[typography.bodyStrong, { color: theme.text }]}>
              {lockedUntilTime
                ? `Termina a las ${lockedUntilTime}`
                : `Próximo cambio previsto: ${nextChangeTime}`}
            </Text>
          </View>
        )}

        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: theme.border,
            paddingTop: spacing.md,
            gap: spacing.md,
          }}
        >
          <View style={{ gap: 4 }}>
            <View style={[shared.rowBetween, { gap: spacing.sm }]}>
              <Text style={[typography.caption, { color: theme.textSubtle, flex: 1 }]}>Conexión escolar</Text>
              <Badge theme={theme} tone={connMeta.tone} label={connMeta.label} />
            </View>
            <Text style={[typography.caption, { color: theme.textMuted }]}>{connMeta.detail}</Text>
            {(lastSyncText || lastAckText) && (
              <Text style={[typography.caption, { color: theme.textSubtle }]}>
                {[
                  lastSyncText ? `Última sync: ${lastSyncText}` : null,
                  lastAckText ? `Último acuse: ${lastAckText}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            )}
          </View>

          {!status.revoked && d && (
            <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: spacing.md }}>
              <View style={[shared.rowBetween, { gap: spacing.sm }]}>
                <Text style={[typography.caption, { color: theme.textSubtle, flex: 1 }]}>Reloj confiable</Text>
                <Badge theme={theme} tone={timeMeta.tone} label={timeMeta.label} />
              </View>
              <Text style={[typography.caption, { color: theme.textMuted }]}>{timeMeta.detail}</Text>
            </View>
          )}
        </View>
      </Card>

      {/* Estado de permisos y protección */}
      {!status.revoked && (
        <Card theme={theme}>
          <View style={[shared.rowBetween, { gap: spacing.sm }]}>
            <Text style={[typography.cardTitle, { color: theme.text, flex: 1, flexShrink: 1 }]}>Protección del teléfono</Text>
            <Badge
              theme={theme}
              tone={summary.allReady ? 'ok' : 'warn'}
              label={`${summary.ready}/${summary.total} listos`}
            />
          </View>
          <View style={{ gap: spacing.md }}>
            <CheckRow
              theme={theme}
              ok={status.accessibilityEnabled}
              label="Servicio de accesibilidad"
              detail={status.accessibilityEnabled ? 'Activo en segundo plano.' : 'Necesario para mostrar la pausa.'}
            />
            <CheckRow
              theme={theme}
              ok={status.notificationsEnabled}
              label="Notificaciones"
              detail={status.notificationsEnabled ? 'Aviso fijo habilitado.' : 'Recomendado para ver cuándo protege.'}
            />
            <CheckRow
              theme={theme}
              ok={status.batteryOptimizationIgnored}
              label="Batería sin restricción"
              detail={status.batteryOptimizationIgnored ? 'Android no cerrará la protección.' : 'Evita cierres automáticos en segundo plano.'}
            />
          </View>
          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: theme.border,
              paddingTop: spacing.md,
              gap: spacing.sm,
            }}
          >
            <View style={[shared.rowBetween, { gap: spacing.sm }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[typography.bodyStrong, { color: theme.text }]}>
                  Protección contra desinstalación (opcional)
                </Text>
                <Text style={[typography.caption, { color: theme.textSubtle }]}>
                  {status.deviceAdminEnabled
                    ? 'Activa. Evita desinstalar la app por error durante la clase.'
                    : status.protectionDisabled
                      ? 'Desactivada. Tu docente ve PROTECTION_DISABLED.'
                      : 'Voluntaria. No borra datos ni cambia tu bloqueo.'}
                </Text>
              </View>
              <Badge
                theme={theme}
                tone={
                  status.deviceAdminEnabled
                    ? 'ok'
                    : status.protectionDisabled
                      ? 'warn'
                      : 'muted'
                }
                label={
                  status.deviceAdminEnabled
                    ? 'Activa'
                    : status.protectionDisabled
                      ? 'Desactivada'
                      : 'Opcional'
                }
              />
            </View>
            {!status.deviceAdminEnabled && (
              <AppButton
                theme={theme}
                variant="secondary"
                label={status.protectionDisabled ? 'Reactivar protección' : 'Activar (opcional)'}
                onPress={() =>
                  openSettings(
                    () => enforcement.requestDeviceAdmin(),
                    'Abrí Ajustes → Seguridad → Apps de administración del dispositivo → Aula Foco.',
                  )
                }
              />
            )}
          </View>
          {!summary.allReady && (
            <AppButton
              theme={theme}
              variant="secondary"
              label="Revisar configuración"
              icon={<GearIcon color={theme.secondaryText} size={18} />}
              onPress={onOpenOnboarding}
            />
          )}
        </Card>
      )}

      {/* Recordatorio breve de privacidad */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          padding: spacing.md + 2,
          borderRadius: radius.md,
          backgroundColor: theme.surfaceMuted,
          borderWidth: 1,
          borderColor: theme.border,
        }}
      >
        <EyeOffIcon color={theme.textSubtle} size={20} />
        <Text style={[typography.caption, { color: theme.textMuted, flex: 1 }]}>
          Aula Foco no lee tus mensajes, fotos ni pantalla. Tu identidad en la escuela es solo un código anónimo.
        </Text>
      </View>

      {/* Detalles técnicos del enrolamiento */}
      <Card theme={theme}>
        <Text style={[typography.label, { color: theme.textSubtle }]}>ENROLAMIENTO</Text>
        <View style={{ gap: spacing.md }}>
          <View style={{ flexDirection: 'row', gap: spacing.lg }}>
            <View style={{ flex: 1 }}>
              <InfoRow theme={theme} label="Escuela" value={status.schoolId ?? '—'} mono />
            </View>
            <View style={{ flex: 1 }}>
              <InfoRow theme={theme} label="Código de alumno" value={shortId(status.studentId, 12)} mono />
            </View>
          </View>
          <InfoRow theme={theme} label="Clave del teléfono" value={shortId(status.deviceId, 20)} mono />
          <InfoRow theme={theme} label="Servidor escolar" value={status.serverUrl ?? '—'} mono />
        </View>
        <AppButton
          theme={theme}
          variant="ghost"
          label="Volver a enrolar con otro QR"
          onPress={onReenroll}
          style={{ marginTop: spacing.xs }}
        />
      </Card>
    </ScreenContainer>
  );
}
