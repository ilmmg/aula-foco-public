package com.aulafoco.enforcement

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

/**
 * Administrador de dispositivo opcional y sin políticas destructivas (solo `<uses-policies />`).
 * Permite detectar si el usuario desactiva la protección contra desinstalación y avisar de inmediato
 * al docente mediante PROTECTION_DISABLED.
 */
class AulaFocoDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        Platform.markDeviceAdminEnabled(context)
        EnforcementService.notifyProtectionChanged(context)
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence =
        context.getString(R.string.aulafoco_device_admin_disable_warning)

    override fun onDisabled(context: Context, intent: Intent) {
        EnforcementService.notifyProtectionChanged(context)
    }
}
