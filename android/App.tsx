import React, { useState, useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { View, StyleSheet } from 'react-native';
import type { Decision, Enrollment } from '../core/src/types.ts';
import { engineBridge } from './src/engine-bridge.ts';
import { EnrollmentScreen } from './src/screens/EnrollmentScreen.tsx';
import { LockScreen } from './src/screens/LockScreen.tsx';
import { DashboardScreen } from './src/screens/DashboardScreen.tsx';

export default function App() {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);

  useEffect(() => {
    if (enrollment) {
      engineBridge.init(enrollment);
      const unsubscribe = engineBridge.onDecision((newDecision) => {
        setDecision(newDecision);
      });
      return () => unsubscribe();
    }
  }, [enrollment]);

  function handleEnroll(serverUrl: string, enr: Enrollment) {
    engineBridge.setServerUrl(serverUrl);
    setEnrollment(enr);
  }

  function handleReset() {
    setEnrollment(null);
    setDecision(null);
  }

  return (
    <View style={styles.container}>
      <StatusBar style={decision?.locked ? 'light' : 'dark'} />
      {!enrollment ? (
        <EnrollmentScreen onEnroll={handleEnroll} />
      ) : decision?.locked ? (
        <LockScreen lockedUntil={decision.lockedUntil} reason={decision.reason} />
      ) : (
        <DashboardScreen
          enrollment={enrollment}
          decision={decision}
          onResetEnrollment={handleReset}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
