import React, { useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { enforcement, type Status } from '../enforcement.ts';
import { CLEARTEXT_WARNING_TEXT, humanizeEnrollmentError } from '../format.ts';
import { inspectEnrollmentDraft, isCleartextUrl, resolveEnrollmentInput } from '../qr.ts';
import {
  AppButton,
  Badge,
  Banner,
  BrandHeader,
  Card,
  ScreenContainer,
} from './components.tsx';
import { AlertIcon, CheckIcon, ChevronLeftIcon, GearIcon, QrIcon } from './icons.tsx';
import { brand, radius, shared, spacing, typography, useAppTheme } from './styles.ts';

/**
 * Enrolamiento presencial: se escanea el QR que muestra la escuela (o se pega su texto). El teléfono
 * genera su clave en el Keystore y la registra con el ticket de un solo uso del QR.
 */
export function EnrollmentScreen({
  onEnrolled,
  onCancel,
  onScanningChange,
}: {
  onEnrolled: (status: Status) => void;
  onCancel?: () => void;
  onScanningChange?: (scanning: boolean) => void;
}) {
  const theme = useAppTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraBlocked, setCameraBlocked] = useState(false);

  // Evita que CameraView dispare varias llamadas seguidas y queme el ticket de un solo uso.
  const scanHandledRef = useRef(false);

  const draft = useMemo(() => inspectEnrollmentDraft(pasted), [pasted]);
  const cleartextWarning = isCleartextUrl(draft.hasUrl && draft.url ? draft.url : serverUrl);

  function updateScanning(next: boolean) {
    setScanning(next);
    onScanningChange?.(next);
  }

  async function enrollWith(text: string) {
    if (busy) return;
    setError(null);
    updateScanning(false);
    try {
      const resolved = resolveEnrollmentInput(text, serverUrl);
      setBusy(true);
      const nextStatus = await enforcement.enroll(
        resolved.serverUrl,
        resolved.schoolId,
        resolved.studentId,
        resolved.ticket,
      );
      onEnrolled(nextStatus);
    } catch (e: unknown) {
      setError(humanizeEnrollmentError(e));
    } finally {
      setBusy(false);
    }
  }

  async function startScan() {
    setError(null);
    setCameraBlocked(false);
    scanHandledRef.current = false;
    try {
      if (!permission?.granted) {
        const result = await requestPermission();
        if (!result.granted) {
          setCameraBlocked(!result.canAskAgain);
          setError(
            result.canAskAgain
              ? 'Sin permiso de cámara: podés concederlo al volver a tocar el botón o pegar el texto del QR abajo.'
              : 'El permiso de cámara está bloqueado. Habilitalo desde Info de la app o pegá el texto del QR abajo.',
          );
          return;
        }
      }
      updateScanning(true);
    } catch (e: unknown) {
      setError(humanizeEnrollmentError(e));
    }
  }

  if (scanning) {
    const topInset = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 28) + 12 : 52;
    return (
      <View style={{ flex: 1, backgroundColor: '#000000' }}>
        <CameraView
          style={{ flex: 1 }}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onMountError={() => {
            updateScanning(false);
            setError('No se pudo abrir la cámara. Podés pegar el texto del QR manualmente.');
          }}
          onBarcodeScanned={({ data }) => {
            if (scanHandledRef.current || busy) return;
            scanHandledRef.current = true;
            void enrollWith(data);
          }}
        />
        {/* Capa visual del escáner sin bloquear la lectura de CameraView */}
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            justifyContent: 'space-between',
            paddingHorizontal: spacing.xl,
            paddingTop: topInset,
            paddingBottom: 36,
          }}
        >
          <View
            style={{
              backgroundColor: 'rgba(6, 17, 36, 0.78)',
              borderRadius: radius.md,
              paddingVertical: spacing.md,
              paddingHorizontal: spacing.lg,
              alignSelf: 'center',
              maxWidth: 320,
              gap: 4,
            }}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '700', textAlign: 'center' }}>
              Escaneá el QR de tu escuela
            </Text>
            <Text style={{ color: '#CBD5E1', fontSize: 13, textAlign: 'center', lineHeight: 18 }}>
              Alineá el código dentro del recuadro. Se leerá solo.
            </Text>
          </View>

          <View style={{ alignItems: 'center', justifyContent: 'center' }} pointerEvents="none">
            <View style={{ width: 224, height: 224, position: 'relative' }}>
              <View style={{ position: 'absolute', top: 0, left: 0, width: 38, height: 38, borderTopWidth: 4, borderLeftWidth: 4, borderColor: brand.orangeLight, borderTopLeftRadius: 18 }} />
              <View style={{ position: 'absolute', top: 0, right: 0, width: 38, height: 38, borderTopWidth: 4, borderRightWidth: 4, borderColor: brand.orangeLight, borderTopRightRadius: 18 }} />
              <View style={{ position: 'absolute', bottom: 0, left: 0, width: 38, height: 38, borderBottomWidth: 4, borderLeftWidth: 4, borderColor: brand.orangeLight, borderBottomLeftRadius: 18 }} />
              <View style={{ position: 'absolute', bottom: 0, right: 0, width: 38, height: 38, borderBottomWidth: 4, borderRightWidth: 4, borderColor: brand.orangeLight, borderBottomRightRadius: 18 }} />
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar escaneo"
            onPress={() => updateScanning(false)}
            style={({ pressed }) => ({
              minHeight: 50,
              borderRadius: radius.md,
              backgroundColor: 'rgba(6, 17, 36, 0.88)',
              borderWidth: 1,
              borderColor: 'rgba(255, 255, 255, 0.25)',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>Cancelar</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <ScreenContainer theme={theme}>
      <BrandHeader
        theme={theme}
        subtitle={onCancel ? 'Re-enrolar teléfono' : 'Vinculación escolar'}
        right={
          onCancel ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Volver al panel"
              onPress={onCancel}
              style={({ pressed }) => ({
                minHeight: 48,
                paddingHorizontal: 12,
                borderRadius: radius.sm,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                backgroundColor: theme.surface,
                borderWidth: 1,
                borderColor: theme.border,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <ChevronLeftIcon color={theme.text} size={16} />
              <Text style={[typography.bodyStrong, { color: theme.text }]}>Volver</Text>
            </Pressable>
          ) : undefined
        }
      />

      <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
        <Badge
          theme={theme}
          tone="info"
          label={onCancel ? 'Nuevo QR requerido' : 'Paso previo · Una sola vez'}
        />
        <Text style={[typography.display, { color: theme.text }]}>
          {onCancel ? 'Vinculá un QR nuevo' : 'Vinculá este teléfono con tu escuela'}
        </Text>
        <Text style={[typography.subtitle, { color: theme.textMuted }]}>
          Pedí en la escuela el código QR de enrolamiento. Vale una sola vez y vence a los 15 minutos.
        </Text>
      </View>

      {error && (
        <Banner
          theme={theme}
          tone="danger"
          title="No pudimos completar el enrolamiento"
          body={error}
          icon={<AlertIcon color={theme.tones.danger.dot} size={20} />}
        >
          {cameraBlocked && (
            <AppButton
              theme={theme}
              variant="secondary"
              label="Abrir Info de la app"
              icon={<GearIcon color={theme.secondaryText} size={18} />}
              onPress={() => {
                if (!enforcement.openAppDetails()) {
                  setError('Abrí manualmente Ajustes → Aplicaciones → Aula Foco Alumno → Permisos → Cámara.');
                }
              }}
            />
          )}
        </Banner>
      )}

      {busy && (
        <Banner
          theme={theme}
          tone="info"
          title="Registrando este teléfono…"
          body="Generando la clave de seguridad del dispositivo y validando el código con la escuela."
        />
      )}

      <AppButton
        theme={theme}
        variant="primary"
        label={busy ? 'Registrando…' : 'Escanear QR de la escuela'}
        loading={busy}
        disabled={busy}
        icon={<QrIcon color={theme.primaryText} size={20} />}
        onPress={() => void startScan()}
        style={{ minHeight: 54 }}
      />

      <View style={[shared.row, { gap: spacing.md, marginVertical: spacing.xs }]}>
        <View style={{ flex: 1, height: 1, backgroundColor: theme.border }} />
        <Text style={[typography.caption, { color: theme.textSubtle }]}>o ingresalo manualmente</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: theme.border }} />
      </View>

      <Card theme={theme}>
        <View style={[shared.rowBetween, { gap: spacing.sm }]}>
          <Text style={[typography.cardTitle, { color: theme.text, flex: 1, flexShrink: 1 }]}>Sin cámara</Text>
          {draft.valid && (
            <Badge
              theme={theme}
              tone="ok"
              label={draft.hasUrl ? 'QR listo con servidor' : 'QR válido'}
            />
          )}
        </View>
        <Text style={[typography.body, { color: theme.textMuted }]}>
          Pegá el texto del QR. Si no incluye la dirección del servidor escolar, completala abajo.
        </Text>

        <View style={{ gap: 6 }}>
          <Text style={[typography.caption, { color: theme.textSubtle }]}>Texto del QR</Text>
          <TextInput
            accessibilityLabel="Texto del QR de enrolamiento"
            style={[
              typography.mono,
              {
                minHeight: 88,
                textAlignVertical: 'top',
                borderWidth: 1,
                borderColor: draft.valid ? theme.tones.ok.border : theme.borderStrong,
                borderRadius: radius.sm,
                padding: spacing.md,
                backgroundColor: theme.isDark ? brand.midnight : '#FFFFFF',
                color: theme.text,
              },
            ]}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            value={pasted}
            onChangeText={(value) => {
              setPasted(value);
              if (error) setError(null);
            }}
            placeholder='{"v":1,"schoolId":"escuela-demo","studentId":"…","ticket":"…"}'
            placeholderTextColor={theme.textSubtle}
            editable={!busy}
          />
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[typography.caption, { color: theme.textSubtle }]}>
            {draft.hasUrl ? 'Dirección del servidor (ya incluida en el QR)' : 'Dirección del servidor escolar'}
          </Text>
          {draft.hasUrl && draft.url ? (
            <View
              style={[
                shared.row,
                {
                  gap: spacing.sm,
                  padding: spacing.md,
                  borderRadius: radius.sm,
                  backgroundColor: theme.tones.ok.bg,
                  borderWidth: 1,
                  borderColor: theme.tones.ok.border,
                },
              ]}
            >
              <CheckIcon color={theme.tones.ok.dot} size={16} />
              <Text style={[typography.mono, { color: theme.tones.ok.text, flex: 1 }]}>{draft.url}</Text>
            </View>
          ) : (
            <TextInput
              accessibilityLabel="Dirección del servidor escolar"
              style={{
                minHeight: 48,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                borderRadius: radius.sm,
                paddingHorizontal: spacing.md,
                paddingVertical: 10,
                fontSize: 14,
                backgroundColor: theme.isDark ? brand.midnight : '#FFFFFF',
                color: theme.text,
              }}
              value={serverUrl}
              onChangeText={(value) => {
                setServerUrl(value);
                if (error) setError(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="http://192.0.2.10:5173"
              placeholderTextColor={theme.textSubtle}
              editable={!busy}
            />
          )}
        </View>

        {cleartextWarning && (
          <Banner
            theme={theme}
            tone="warn"
            title="Servidor sin HTTPS"
            body={CLEARTEXT_WARNING_TEXT}
            icon={<AlertIcon color={theme.tones.warn.dot} size={20} />}
          />
        )}

        <AppButton
          theme={theme}
          variant="secondary"
          label="Enrolar con el texto"
          disabled={busy || !pasted.trim()}
          onPress={() => void enrollWith(pasted)}
        />
      </Card>

      <Text style={[typography.caption, { color: theme.textSubtle, textAlign: 'center', paddingHorizontal: spacing.sm }]}>
        La clave de seguridad queda guardada dentro de tu teléfono. Aula Foco no guarda tu nombre en el servidor.
      </Text>
    </ScreenContainer>
  );
}
