import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { enforcement, REASON_TEXT, type Status } from '../enforcement.ts';
import { s } from './styles.ts';

export function DashboardScreen({ status, onReenroll }: { status: Status; onReenroll: () => void }) {
  const d = status.decision;
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
      <Text style={s.title}>Aula Foco</Text>

      {status.revoked && (
        <View style={s.card}>
          <Text style={[s.cardTitle, { color: '#dc2626' }]}>Este teléfono ya no está enrolado</Text>
          <Text style={s.body}>La escuela enroló otro teléfono para vos. Para volver a usar este, pedí un QR nuevo.</Text>
          <TouchableOpacity style={s.buttonSecondary} onPress={onReenroll}>
            <Text style={s.buttonSecondaryText}>Escanear un QR nuevo</Text>
          </TouchableOpacity>
        </View>
      )}

      {!status.accessibilityEnabled && (
        <View style={s.card}>
          <Text style={[s.cardTitle, { color: '#b45309' }]}>La pausa está desactivada</Text>
          <Text style={s.body}>El servicio de accesibilidad está apagado. Tu docente lo ve en su panel.</Text>
          <TouchableOpacity style={s.buttonSecondary} onPress={() => enforcement.openAccessibilitySettings()}>
            <Text style={s.buttonSecondaryText}>Activar</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={s.card}>
        <Text style={s.label}>Estado</Text>
        <Text style={s.cardTitle}>{d?.locked ? 'Pausa de clase' : 'Teléfono libre'}</Text>
        <Text style={s.body}>{d ? REASON_TEXT[d.reason] : 'Calculando…'}</Text>
        {d && <Text style={s.mono}>Hora: {d.quality}</Text>}
      </View>

      <View style={s.card}>
        <Text style={s.label}>Enrolamiento</Text>
        <Text style={s.mono}>Escuela: {status.schoolId}</Text>
        <Text style={s.mono}>Alumno: {status.studentId}</Text>
        <Text style={s.mono}>Teléfono: {status.deviceId?.slice(0, 16)}…</Text>
        <Text style={s.mono}>Servidor: {status.serverUrl}</Text>
      </View>
    </ScrollView>
  );
}
