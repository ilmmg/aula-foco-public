import React, { useState } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ScrollView, SafeAreaView, Alert } from 'react-native';
import type { Enrollment } from '../../../core/src/types.ts';

interface EnrollmentScreenProps {
  onEnroll: (serverUrl: string, enrollment: Enrollment) => void;
}

export function EnrollmentScreen({ onEnroll }: EnrollmentScreenProps) {
  const [serverUrl, setServerUrl] = useState('http://localhost:3000');
  const [studentId, setStudentId] = useState('alumno-1');
  const [deviceId, setDeviceId] = useState('celular-alumno-1');
  const [schoolId, setSchoolId] = useState('escuela-demo');
  const [jsonInput, setJsonInput] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleAutoEnroll() {
    setLoading(true);
    try {
      const res = await fetch(`${serverUrl.replace(/\/+$/, '')}/api/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolId,
          studentId,
          deviceId,
          name: 'Alumno ' + studentId,
        }),
      });
      const data = await res.json();
      if (data.ok && data.enrollment) {
        onEnroll(serverUrl, data.enrollment);
      } else {
        Alert.alert('Error', data.error ?? 'No se pudo enrolar con el servidor');
      }
    } catch (e: any) {
      Alert.alert('Error de conexión', e.message);
    } finally {
      setLoading(false);
    }
  }

  function handleJsonEnroll() {
    try {
      const parsed = JSON.parse(jsonInput);
      if (parsed.deviceId && parsed.studentId && parsed.schoolId && parsed.schoolKey && parsed.timeKey) {
        onEnroll(serverUrl, parsed as Enrollment);
      } else {
        Alert.alert('Formato inválido', 'El JSON debe incluir deviceId, studentId, schoolId, schoolKey y timeKey.');
      }
    } catch {
      Alert.alert('JSON Inválido', 'Verificá el texto pegado.');
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <Text style={styles.logo}>🛡️</Text>
          <Text style={styles.title}>Enrolamiento Escolar</Text>
          <Text style={styles.subtitle}>
            Vinculá este dispositivo con tu escuela para activar el protocolo seguro de Aula Foco.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Servidor del Colegio</Text>
          <TextInput
            style={styles.input}
            value={serverUrl}
            onChangeText={setServerUrl}
            placeholder="http://192.168.1.50:3000"
            autoCapitalize="none"
          />

          <Text style={styles.sectionTitle}>Enrolamiento Automático (Demo)</Text>
          <TextInput
            style={styles.input}
            value={studentId}
            onChangeText={setStudentId}
            placeholder="ID de Alumno (ej: alumno-1)"
            autoCapitalize="none"
          />
          <TextInput
            style={styles.input}
            value={deviceId}
            onChangeText={setDeviceId}
            placeholder="ID de Dispositivo (ej: celular-1)"
            autoCapitalize="none"
          />

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleAutoEnroll}
            disabled={loading}
          >
            <Text style={styles.buttonText}>{loading ? 'Enrolando...' : 'Enrolar con el Colegio'}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>O pegar configuración del QR (JSON)</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            value={jsonInput}
            onChangeText={setJsonInput}
            placeholder='{"deviceId":"...","studentId":"...", ...}'
            multiline
            numberOfLines={4}
            autoCapitalize="none"
          />
          <TouchableOpacity style={styles.secondaryButton} onPress={handleJsonEnroll}>
            <Text style={styles.secondaryButtonText}>Aplicar configuración</Text>
          </TouchableOpacity>
        </View>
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
    alignItems: 'center',
    marginVertical: 24,
  },
  logo: {
    fontSize: 48,
    marginBottom: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#1e293b',
  },
  subtitle: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    marginTop: 6,
    paddingHorizontal: 20,
    lineHeight: 18,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 16,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 8,
    elevation: 1,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 8,
    marginTop: 4,
  },
  input: {
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  textArea: {
    height: 90,
    textAlignVertical: 'top',
    fontFamily: 'monospace',
    fontSize: 12,
  },
  button: {
    backgroundColor: '#4f46e5',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  secondaryButton: {
    backgroundColor: '#0f172a',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
});
