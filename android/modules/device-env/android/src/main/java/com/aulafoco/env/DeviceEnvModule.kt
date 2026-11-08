package com.aulafoco.env

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableNativeMap

/**
 * Módulo nativo que provee las lecturas seguras de plataforma para el motor de decisión (Env).
 * Corresponde a la sección 6.1 del protocolo normativo.
 */
class DeviceEnvModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    override fun getName(): String = "DeviceEnvModule"

    @ReactMethod
    fun getEnv(promise: Promise) {
        try {
            val context = reactApplicationContext
            val monoMs = SystemClock.elapsedRealtime()
            val wallMs = System.currentTimeMillis()

            val bootCount = try {
                Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 1)
            } catch (e: Exception) {
                1
            }
            val bootId = "boot-$bootCount"

            val autoTimeSetting = try {
                Settings.Global.getInt(context.contentResolver, Settings.Global.AUTO_TIME, 0)
            } catch (e: Exception) {
                0
            }
            val autoTime = (autoTimeSetting == 1)

            val map = WritableNativeMap().apply {
                putDouble("monoMs", monoMs.toDouble())
                putDouble("wallMs", wallMs.toDouble())
                putString("bootId", bootId)
                putBoolean("autoTime", autoTime)
            }

            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("ENV_ERROR", e.message, e)
        }
    }
}
