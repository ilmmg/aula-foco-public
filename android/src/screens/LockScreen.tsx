import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Linking, SafeAreaView } from 'react-native';

interface LockScreenProps {
  lockedUntil: number | null;
  reason: string;
}

export function LockScreen({ lockedUntil }: LockScreenProps) {
  const [timeLeft, setTimeLeft] = useState<string>('Calculando...');

  useEffect(() => {
    function updateCountdown() {
      if (!lockedUntil) {
        setTimeLeft('En curso');
        return;
      }
      const now = Date.now();
      const diff = Math.max(0, lockedUntil - now);
      if (diff === 0) {
        setTimeLeft('Finalizando...');
        return;
      }
      const minutes = Math.floor(diff / 60000);
      const seconds = Math.floor((diff % 60000) / 1000);
      setTimeLeft(`${minutes}m ${seconds < 10 ? '0' : ''}${seconds}s`);
    }

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [lockedUntil]);

  function handleEmergencyCall() {
    Linking.openURL('tel:911').catch((err) => console.log('Error abriendo discador:', err));
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        {/* Escudo visual */}
        <View style={styles.shieldBadge}>
          <Text style={styles.shieldIcon}>🛡️</Text>
        </View>

        <Text style={styles.title}>Modo Aula Foco Activo</Text>
        <Text style={styles.subtitle}>
          Este dispositivo se encuentra pausado temporalmente por orden docente durante el horario escolar autorizado por tu tutor.
        </Text>

        {/* Cuenta Regresiva */}
        <View style={styles.timerCard}>
          <Text style={styles.timerLabel}>TIEMPO RESTANTE DE CLASE</Text>
          <Text style={styles.timerValue}>{timeLeft}</Text>
          {lockedUntil && (
            <Text style={styles.timerSubtext}>
              Desbloqueo automático a las {new Date(lockedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} hs
            </Text>
          )}
        </View>

        {/* Garantía de Privacidad */}
        <View style={styles.privacyCard}>
          <Text style={styles.privacyText}>
            🔒 <Text style={styles.bold}>Garantía de Privacidad:</Text> Aula Foco no accede a tus mensajes, fotos, aplicaciones ni historial. Solo gestiona la pausa temporal del aula.
          </Text>
        </View>

        {/* Botón de Emergencia (RFC y protocolo §11: llamadas nunca bloqueadas) */}
        <TouchableOpacity style={styles.emergencyButton} onPress={handleEmergencyCall}>
          <Text style={styles.emergencyText}>📞 Llamada de Emergencia (911)</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a', // Slate 900
  },
  content: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  shieldBadge: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: 'rgba(239, 68, 68, 0.15)', // Rose con transparencia
    borderWidth: 2,
    borderColor: '#ef4444',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  shieldIcon: {
    fontSize: 48,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#ffffff',
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 14,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 28,
  },
  timerCard: {
    width: '100%',
    backgroundColor: 'rgba(30, 41, 59, 0.8)',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 24,
  },
  timerLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#f87171',
    letterSpacing: 1,
    marginBottom: 8,
  },
  timerValue: {
    fontSize: 40,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 2,
  },
  timerSubtext: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 6,
  },
  privacyCard: {
    width: '100%',
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 24,
  },
  privacyText: {
    fontSize: 12,
    color: '#cbd5e1',
    lineHeight: 18,
  },
  bold: {
    fontWeight: 'bold',
  },
  emergencyButton: {
    width: '100%',
    backgroundColor: '#dc2626',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  emergencyText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: 'bold',
  },
});
