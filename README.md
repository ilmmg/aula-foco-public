# Aula Foco

Control parental educativo no invasivo para escuelas BYOD. El docente puede bloquear temporalmente los teléfonos del aula, solo si el tutor lo autorizó y dentro del horario que el tutor firmó.

## Estado

| Componente | Estado |
|---|---|
| [Protocolo del núcleo](docs/protocolo-nucleo.md) | Borrador normativo v1 |
| [`core/`](core) — núcleo de decisión (TypeScript) | Implementado y probado |
| Backend (atestaciones de hora, relevo de mensajes, acuses) | Pendiente |
| App del tutor y del docente (React Native o Flutter) | Pendiente (diseño en Figma) |
| Módulo nativo iOS (FamilyControls / ManagedSettings / DeviceActivity) | Pendiente: portar el núcleo a Swift |
| Módulo nativo Android (AccessibilityService / DevicePolicyManager) | Pendiente: portar el núcleo a Kotlin |
