import { StyleSheet } from 'react-native';

export const colors = {
  indigo: '#4f46e5',
  slate900: '#0f172a',
  slate600: '#475569',
  slate400: '#94a3b8',
  bg: '#f8fafc',
  card: '#ffffff',
  green: '#059669',
  red: '#dc2626',
  amber: '#b45309',
};

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: 20, paddingTop: 48, gap: 16 },
  title: { fontSize: 26, fontWeight: '700', color: colors.slate900 },
  subtitle: { fontSize: 15, color: colors.slate600, lineHeight: 21 },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: 16, gap: 8, borderWidth: 1, borderColor: '#e2e8f0' },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.slate900 },
  body: { fontSize: 14, color: colors.slate600, lineHeight: 20 },
  label: { fontSize: 12, fontWeight: '600', color: colors.slate400, textTransform: 'uppercase' },
  mono: { fontFamily: 'monospace', fontSize: 12, color: colors.slate600 },
  input: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, padding: 12, fontSize: 14, backgroundColor: '#fff', color: colors.slate900 },
  button: { backgroundColor: colors.indigo, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  buttonSecondary: { backgroundColor: '#e0e7ff', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  buttonSecondaryText: { color: colors.indigo, fontWeight: '700', fontSize: 14 },
  ok: { color: colors.green, fontWeight: '700' },
  pending: { color: colors.amber, fontWeight: '700' },
  error: { color: colors.red, fontSize: 14 },
});
