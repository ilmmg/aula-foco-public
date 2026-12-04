import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { enforcement, type Status } from '../enforcement.ts';
import { parseEnrollmentQr, QrError } from '../qr.ts';
import { s } from './styles.ts';

/**
 * Enrolamiento presencial: se escanea el QR que muestra la escuela (o se pega su texto). El teléfono
 * genera su clave en el Keystore y la registra con el ticket de un solo uso del QR.
 */
export function EnrollmentScreen({ onEnrolled }: { onEnrolled: (status: Status) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enrollWith(text: string) {
    setError(null);
    setScanning(false);
    try {
      const qr = parseEnrollmentQr(text);
      const url = qr.url ?? serverUrl.trim();
      if (!url) throw new QrError('Falta la dirección del servidor escolar.');
      setBusy(true);
      onEnrolled(await enforcement.enroll(url, qr.schoolId, qr.studentId, qr.ticket));
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  }

  async function startScan() {
    if (!permission?.granted && !(await requestPermission()).granted) {
      setError('Sin permiso de cámara: podés pegar el texto del QR.');
      return;
    }
    setScanning(true);
  }

  if (scanning) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <CameraView
          style={{ flex: 1 }}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => enrollWith(data)}
        />
        <TouchableOpacity style={[s.buttonSecondary, { margin: 20 }]} onPress={() => setScanning(false)}>
          <Text style={s.buttonSecondaryText}>Cancelar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
      <Text style={s.title}>Aula Foco</Text>
      <Text style={s.subtitle}>
        Pedí en la escuela el QR de enrolamiento de este teléfono. Vale una sola vez y por 15 minutos.
      </Text>

      <TouchableOpacity style={s.button} onPress={startScan} disabled={busy}>
        <Text style={s.buttonText}>Escanear QR de la escuela</Text>
      </TouchableOpacity>

      <View style={s.card}>
        <Text style={s.cardTitle}>Sin cámara</Text>
        <Text style={s.body}>Pegá el texto del QR. Si no trae la dirección del servidor, completala abajo.</Text>
        <TextInput style={[s.input, { minHeight: 80 }]} multiline value={pasted} onChangeText={setPasted} placeholder='{"v":1,"schoolId":"…"}' />
        <TextInput style={s.input} value={serverUrl} onChangeText={setServerUrl} autoCapitalize="none" keyboardType="url" placeholder="http://192.168.0.10:5173" />
        <TouchableOpacity style={s.buttonSecondary} onPress={() => enrollWith(pasted)} disabled={busy || !pasted}>
          <Text style={s.buttonSecondaryText}>Enrolar con el texto</Text>
        </TouchableOpacity>
      </View>

      {busy && <ActivityIndicator />}
      {error && <Text style={s.error}>{error}</Text>}
    </ScrollView>
  );
}
