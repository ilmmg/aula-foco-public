import React, { useEffect, useState } from 'react';
import { Linking, Text, TouchableOpacity, View } from 'react-native';
import type { DecisionInfo } from '../enforcement.ts';

/** Pantalla de pausa dentro de la app. Fuera de ella, la muestra el servicio de accesibilidad. */
export function LockScreen({ decision }: { decision: DecisionInfo }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const until = decision.lockedUntil;
  const left = until === null ? null : Math.max(0, until - Date.now());
  const countdown = left === null ? '' : `${Math.floor(left / 60000)} min ${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')} s`;

  return (
    <View style={{ flex: 1, backgroundColor: '#0f172a', alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 }}>
      <Text style={{ fontSize: 56 }}>🛡️</Text>
      <Text style={{ color: '#fff', fontSize: 26, fontWeight: '700' }}>Pausa de clase</Text>
      <Text style={{ color: '#cbd5e1', fontSize: 15, textAlign: 'center' }}>
        Tu docente pausó el teléfono durante la clase, dentro del horario que autorizó tu tutor.
      </Text>
      {until !== null && (
        <Text style={{ color: '#fca5a5', fontSize: 18, fontWeight: '700' }}>
          Hasta las {new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {countdown}
        </Text>
      )}
      <TouchableOpacity
        style={{ backgroundColor: '#dc2626', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 24 }}
        onPress={() => Linking.openURL('tel:911').catch(() => {})}
      >
        <Text style={{ color: '#fff', fontWeight: '700' }}>Llamada de emergencia</Text>
      </TouchableOpacity>
    </View>
  );
}
