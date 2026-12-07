import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { enforcement, type Status } from './src/enforcement.ts';
import { EnrollmentScreen } from './src/screens/EnrollmentScreen.tsx';
import { OnboardingScreen } from './src/screens/OnboardingScreen.tsx';
import { DashboardScreen } from './src/screens/DashboardScreen.tsx';
import { LockScreen } from './src/screens/LockScreen.tsx';

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [onboarding, setOnboarding] = useState(false);
  const [reenrolling, setReenrolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    enforcement.getStatus().then(setStatus, (e) => setError(String(e?.message ?? e)));
  }, []);

  useEffect(() => {
    if (!enforcement.available) {
      setError('Esta app necesita su módulo nativo: instalá el APK de Aula Foco (no funciona en Expo Go).');
      return;
    }
    refresh();
    // Al volver de Ajustes (accesibilidad, batería) se relee el estado.
    const appState = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    const decisions = enforcement.onDecision((decision) => setStatus((prev) => (prev ? { ...prev, decision } : prev)));
    return () => {
      appState.remove();
      decisions();
    };
  }, [refresh]);

  useEffect(() => {
    if (status?.enrolled) enforcement.startProtection().catch(() => {});
  }, [status?.enrolled]);

  let screen: React.ReactNode;
  if (error) {
    screen = (
      <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
        <Text style={{ color: '#dc2626', fontSize: 15 }}>{error}</Text>
      </View>
    );
  } else if (!status) {
    screen = <View style={{ flex: 1 }} />;
  } else if (!status.enrolled || reenrolling) {
    screen = (
      <EnrollmentScreen
        onEnrolled={(next) => {
          setStatus(next);
          setReenrolling(false);
          setOnboarding(true);
        }}
      />
    );
  } else if (onboarding || !status.accessibilityEnabled) {
    screen = <OnboardingScreen status={status} onRefresh={refresh} onDone={() => setOnboarding(false)} />;
  } else if (status.decision?.locked) {
    screen = <LockScreen decision={status.decision} />;
  } else {
    screen = <DashboardScreen status={status} onReenroll={() => setReenrolling(true)} />;
  }

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style={status?.decision?.locked ? 'light' : 'dark'} />
      {screen}
    </View>
  );
}
