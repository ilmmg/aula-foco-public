import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, SafeAreaView } from 'react-native';
import type { Decision, Enrollment } from '../../../core/src/types.ts';
import { engineBridge } from '../engine-bridge.ts';

interface DashboardScreenProps {
  enrollment: Enrollment;
  decision: Decision | null;
  onResetEnrollment: () => void;
}

export function DashboardScreen({ enrollment, decision, onResetEnrollment }: DashboardScreenProps) {
  function getReasonText(reason?: string) {
    switch (reason) {
      case 'NO_SESSION':
        return 'No hay ninguna clase con orden de bloqueo activa.';
      case 'OUTSIDE_AUTHORIZED_WINDOW':
        return 'El docente ordenó un bloqueo, pero estás fuera del horario autorizado por tus tutores.';
      case 'NO_AUTHORIZATION':
        return 'Tus tutores aún no han firmado la autorización de ventanas horarias.';
      case 'REVOKED_BY_GUARDIAN':
        return 'Tu tutor expresó su oposición al bloqueo (Art. 641 CCyC). El teléfono permanece libre.';
      case 'SESSION_PENDING':
        return 'Hay un bloqueo programado para más tarde.';
      case 'NO_TRUSTED_TIME':
        return 'Sincronizando hora confiable con el servidor escolar...';
      default:
        return 'Dispositivo libre para su uso habitual.';
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerTop}>
            <Text style={styles.title}>Aula Foco</Text>
            <View style={styles.activePill}>
              <View style={styles.activeDot} />
              <Text style={styles.activeText}>Protección Activa</Text>
            </View>
          </View>
          <Text style={styles.subtitle}>Núcleo criptográfico de decisión ejecutándose en el dispositivo.</Text>
        </View>

        {/* Estado Actual */}
        <View style={styles.statusCard}>
          <View style={styles.statusHeader}>
            <Text style={styles.statusIcon}>🟢</Text>
            <View>
              <Text style={styles.statusTitle}>Dispositivo Libre</Text>
              <Text style={styles.statusSub}>{decision ? decision.reason : 'NO_SESSION'}</Text>
            </View>
          </View>
          <Text style={styles.statusDesc}>{getReasonText(decision?.reason)}</Text>
        </View>

        {/* Datos de Enrolamiento */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Datos del Alumno</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Alumno:</Text>
            <Text style={styles.val}>{enrollment.studentId}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Dispositivo:</Text>
            <Text style={styles.val}>{enrollment.deviceId}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Escuela:</Text>
            <Text style={styles.val}>{enrollment.schoolId}</Text>
          </View>
        </View>

        {/* Reloj Confiable */}
        {decision?.clock && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Reloj Confiable (Protocolo §6)</Text>
            <View style={styles.row}>
              <Text style={styles.label}>Calidad:</Text>
              <Text style={[styles.val, styles.qualityBadge]}>{decision.clock.quality}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Reloj del Sistema:</Text>
              <Text style={styles.val}>{decision.clock.wallTrusted ? 'Verificado' : 'No verificado'}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Hora Estimada:</Text>
              <Text style={styles.val}>
                {decision.clock.now ? new Date(decision.clock.now).toLocaleTimeString() : '—'}
              </Text>
            </View>
          </View>
        )}

        {/* Acciones */}
        <TouchableOpacity style={styles.syncButton} onPress={() => engineBridge.syncTime()}>
          <Text style={styles.syncButtonText}>🔄 Sincronizar Hora y Mensajes</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.resetButton} onPress={onResetEnrollment}>
          <Text style={styles.resetButtonText}>Desvincular Dispositivo</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  scroll: {
    padding: 20,
  },
  header: {
    marginBottom: 20,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#0f172a',
  },
  subtitle: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 4,
  },
  activePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ecfdf5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10b981',
    marginRight: 6,
  },
  activeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#065f46',
  },
  statusCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 16,
  },
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  statusIcon: {
    fontSize: 24,
    marginRight: 12,
  },
  statusTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#0f172a',
  },
  statusSub: {
    fontSize: 12,
    color: '#64748b',
    fontFamily: 'monospace',
  },
  statusDesc: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 18,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 16,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#334155',
    marginBottom: 12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  label: {
    fontSize: 12,
    color: '#64748b',
  },
  val: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  qualityBadge: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    fontFamily: 'monospace',
  },
  syncButton: {
    backgroundColor: '#4f46e5',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 12,
  },
  syncButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  resetButton: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  resetButtonText: {
    color: '#94a3b8',
    fontSize: 12,
  },
});
