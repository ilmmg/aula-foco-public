import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { enforcement, type Status } from './src/enforcement.ts';
import { humanizeEnrollmentError } from './src/format.ts';
import { EnrollmentScreen } from './src/screens/EnrollmentScreen.tsx';
import { OnboardingScreen } from './src/screens/OnboardingScreen.tsx';
import { DashboardScreen } from './src/screens/DashboardScreen.tsx';
import { LockScreen } from './src/screens/LockScreen.tsx';
import { AppButton, Banner, BrandEmblem, BrandHeader } from './src/screens/components.tsx';
import { AlertIcon } from './src/screens/icons.tsx';
import { brand, spacing, typography, useAppTheme } from './src/screens/styles.ts';

type OnboardingMode = 'none' | 'step1' | 'step2' | 'step3';

export default function App() {
  const theme = useAppTheme();
  const [status, setStatus] = useState<Status | null>(null);
  const [onboardingMode, setOnboardingMode] = useState<OnboardingMode>('none');
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [reenrolling, setReenrolling] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback((showSpinner = false) => {
    if (!enforcement.available) {
      setError('Esta app necesita su módulo nativo: instalá el APK de Aula Foco (no funciona en Expo Go).');
      return;
    }
    if (showSpinner) setRefreshing(true);
    enforcement
      .getStatus()
      .then((next) => {
        setError(null);
        setStatus(next);
      })
      .catch((e: unknown) => {
        setError(humanizeEnrollmentError(e));
      })
      .finally(() => {
        if (showSpinner) setRefreshing(false);
      });
  }, []);

  useEffect(() => {
    loadStatus(false);
    // Al volver de Ajustes (accesibilidad, batería, notificaciones) se relee el estado real.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') loadStatus(false);
    });
    const unsubscribeDecision = enforcement.onDecision((decision) => {
      setStatus((prev) => (prev ? { ...prev, decision } : prev));
    });
    const unsubscribeStatus = enforcement.onStatusChanged((update) => {
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              revoked: update.revoked,
              connection: update.connection,
              ...(update.deviceAdminEnabled !== undefined
                ? { deviceAdminEnabled: update.deviceAdminEnabled }
                : null),
              ...(update.protectionDisabled !== undefined
                ? { protectionDisabled: update.protectionDisabled }
                : null),
            }
          : prev,
      );
    });
    const unsubscribeRevoked = enforcement.onRevoked(() => {
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              revoked: true,
              connection: {
                state: 'revoked',
                lastSyncAt: prev.connection?.lastSyncAt ?? null,
                lastAckAt: prev.connection?.lastAckAt ?? null,
              },
            }
          : prev,
      );
      loadStatus(false);
    });
    return () => {
      appState.remove();
      unsubscribeDecision();
      unsubscribeStatus();
      unsubscribeRevoked();
    };
  }, [loadStatus]);

  useEffect(() => {
    if (status?.enrolled && !status.revoked) {
      enforcement.startProtection().catch(() => {});
    }
  }, [status?.enrolled, status?.revoked]);

  let screen: React.ReactNode;
  let statusBarStyle: 'light' | 'dark' = theme.isDark ? 'light' : 'dark';

  if (error) {
    screen = (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.bg,
          justifyContent: 'center',
          paddingHorizontal: spacing.xl,
          gap: spacing.xl,
        }}
      >
        <BrandHeader theme={theme} subtitle="App del Alumno" />
        <Banner
          theme={theme}
          tone="danger"
          title="No pudimos iniciar Aula Foco"
          body={error}
          icon={<AlertIcon color={theme.tones.danger.dot} size={22} />}
        >
          {enforcement.available && (
            <AppButton
              theme={theme}
              variant="primary"
              label="Reintentar"
              onPress={() => {
                setError(null);
                setStatus(null);
                loadStatus(false);
              }}
            />
          )}
        </Banner>
      </View>
    );
  } else if (!status) {
    statusBarStyle = 'light';
    screen = (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.isDark ? brand.midnight : brand.navy,
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.lg,
          padding: spacing.xxl,
        }}
      >
        <BrandEmblem dark width={92} />
        <Text style={{ fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>
          <Text style={{ color: '#FFFFFF' }}>Aula </Text>
          <Text style={{ color: brand.orangeLight }}>Foco</Text>
        </Text>
        <ActivityIndicator color={brand.orangeLight} size="small" />
      </View>
    );
  } else if (!status.enrolled || reenrolling) {
    if (scanning) statusBarStyle = 'light';
    screen = (
      <EnrollmentScreen
        onScanningChange={setScanning}
        onCancel={
          status.enrolled
            ? () => {
                setScanning(false);
                setReenrolling(false);
              }
            : undefined
        }
        onEnrolled={(next) => {
          setScanning(false);
          setStatus(next);
          setReenrolling(false);
          setOnboardingDismissed(false);
          setOnboardingMode('step1');
        }}
      />
    );
  } else if (status.revoked) {
    // Un teléfono revocado va directo al panel para mostrar la alerta y permitir re-enrolar.
    screen = (
      <DashboardScreen
        status={status}
        refreshing={refreshing}
        onRefresh={() => loadStatus(true)}
        onReenroll={() => setReenrolling(true)}
        onOpenOnboarding={() => {
          setOnboardingDismissed(false);
          setOnboardingMode('step1');
        }}
      />
    );
  } else if (
    onboardingMode !== 'none' ||
    (!status.accessibilityEnabled && !onboardingDismissed)
  ) {
    const initialStep: 1 | 2 | 3 =
      onboardingMode === 'step1' ? 1 : onboardingMode === 'step3' ? 3 : 2;
    screen = (
      <OnboardingScreen
        key={onboardingMode}
        status={status}
        initialStep={initialStep}
        onRefresh={() => loadStatus(false)}
        onDone={() => {
          setOnboardingMode('none');
          setOnboardingDismissed(true);
        }}
        onSkipToDashboard={
          onboardingMode !== 'step1'
            ? () => {
                setOnboardingMode('none');
                setOnboardingDismissed(true);
              }
            : undefined
        }
      />
    );
  } else if (status.decision?.locked) {
    statusBarStyle = 'light';
    screen = <LockScreen decision={status.decision} />;
  } else {
    screen = (
      <DashboardScreen
        status={status}
        refreshing={refreshing}
        onRefresh={() => loadStatus(true)}
        onReenroll={() => setReenrolling(true)}
        onOpenOnboarding={() => {
          setOnboardingDismissed(false);
          setOnboardingMode(status.accessibilityEnabled ? 'step3' : 'step2');
        }}
      />
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: statusBarStyle === 'light' && !theme.isDark && (!status || status.decision?.locked || scanning) ? brand.midnight : theme.bg }}>
      <StatusBar style={statusBarStyle} />
      {screen}
    </View>
  );
}
