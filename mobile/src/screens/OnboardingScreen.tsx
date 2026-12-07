import React, { useState } from 'react';
import { PermissionsAndroid, Platform, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { enforcement, type Status } from '../enforcement.ts';
import { s } from './styles.ts';

/**
 * Configuración en 3 pasos: 1) qué hace la app y qué autorizó el tutor; 2) activar el servicio de
 * accesibilidad (con la guía de "ajustes restringidos" de Android 13+ para la instalación directa);
 * 3) notificaciones, excepción de batería y verificación final.
 */
export function OnboardingScreen({ status, onRefresh, onDone }: { status: Status; onRefresh: () => void; onDone: () => void }) {
  const [step, setStep] = useState(1);
  const android13 = Platform.OS === 'android' && Number(Platform.Version) >= 33;

  async function requestNotifications() {
    if (android13) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    onRefresh();
  }

  const check = (ok: boolean, label: string) => (
    <Text style={s.body}>
      <Text style={ok ? s.ok : s.pending}>{ok ? '✓' : '•'}</Text> {label}
    </Text>
  );

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
      <Text style={s.label}>Paso {step} de 3</Text>

      {step === 1 && (
        <>
          <Text style={s.title}>Qué hace Aula Foco</Text>
          <View style={s.card}>
            <Text style={s.body}>
              Durante la clase, tu docente puede pausar el teléfono solo dentro del horario que tu tutor autorizó con su firma. Si tu
              tutor se opone, no hay pausa.
            </Text>
            <Text style={s.body}>La pausa termina sola: a la hora indicada o cuando termina el horario autorizado.</Text>
            <Text style={s.body}>Llamar siempre funciona, también a emergencias.</Text>
            <Text style={s.body}>
              Aula Foco no lee tus mensajes, fotos, ni lo que hay en la pantalla, y la escuela no guarda tu nombre: solo un código.
            </Text>
          </View>
          <TouchableOpacity style={s.button} onPress={() => setStep(2)}>
            <Text style={s.buttonText}>Entendido</Text>
          </TouchableOpacity>
        </>
      )}

      {step === 2 && (
        <>
          <Text style={s.title}>Activar la pausa</Text>
          <View style={s.card}>
            <Text style={s.body}>
              Para mostrar la pantalla de pausa sobre otras apps, activá “Aula Foco” en Ajustes → Accesibilidad. El servicio solo ve
              qué app está abierta, nunca su contenido.
            </Text>
            {check(status.accessibilityEnabled, 'Servicio de accesibilidad activo')}
            <TouchableOpacity style={s.buttonSecondary} onPress={() => enforcement.openAccessibilitySettings()}>
              <Text style={s.buttonSecondaryText}>Abrir ajustes de accesibilidad</Text>
            </TouchableOpacity>
          </View>
          {android13 && !status.accessibilityEnabled && (
            <View style={s.card}>
              <Text style={s.cardTitle}>¿El interruptor aparece bloqueado?</Text>
              <Text style={s.body}>
                Android bloquea este ajuste en apps instaladas fuera de Play Store. Abrí Info de la app → menú ⋮ (arriba a la derecha) →
                “Permitir ajustes restringidos”, y volvé a activar el servicio.
              </Text>
              <TouchableOpacity style={s.buttonSecondary} onPress={() => enforcement.openAppDetails()}>
                <Text style={s.buttonSecondaryText}>Abrir Info de la app</Text>
              </TouchableOpacity>
            </View>
          )}
          <TouchableOpacity style={[s.button, !status.accessibilityEnabled && { opacity: 0.4 }]} disabled={!status.accessibilityEnabled} onPress={() => setStep(3)}>
            <Text style={s.buttonText}>Siguiente</Text>
          </TouchableOpacity>
        </>
      )}

      {step === 3 && (
        <>
          <Text style={s.title}>Que no se apague sola</Text>
          <View style={s.card}>
            <Text style={s.body}>
              Algunos teléfonos cierran las apps en segundo plano. Permití las notificaciones (Aula Foco muestra una fija mientras
              protege) y quitá la optimización de batería.
            </Text>
            <TouchableOpacity style={s.buttonSecondary} onPress={requestNotifications}>
              <Text style={s.buttonSecondaryText}>Permitir notificaciones</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.buttonSecondary} onPress={() => enforcement.requestIgnoreBatteryOptimizations()}>
              <Text style={s.buttonSecondaryText}>Quitar optimización de batería</Text>
            </TouchableOpacity>
          </View>
          <View style={s.card}>
            <Text style={s.cardTitle}>Verificación</Text>
            {check(status.enrolled, 'Teléfono enrolado en la escuela')}
            {check(status.accessibilityEnabled, 'Servicio de accesibilidad activo')}
            {check(status.notificationsEnabled, 'Notificaciones permitidas')}
            {check(status.batteryOptimizationIgnored, 'Sin optimización de batería')}
          </View>
          <TouchableOpacity style={s.button} onPress={onDone}>
            <Text style={s.buttonText}>Listo</Text>
          </TouchableOpacity>
        </>
      )}
    </ScrollView>
  );
}
