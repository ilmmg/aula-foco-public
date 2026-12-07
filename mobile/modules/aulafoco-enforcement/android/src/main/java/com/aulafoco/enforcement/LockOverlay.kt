package com.aulafoco.enforcement

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.net.Uri
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import com.aulafoco.core.Decision
import java.text.DateFormat
import java.util.Date

/**
 * Pantalla de pausa sobre otras apps. Se agrega como TYPE_ACCESSIBILITY_OVERLAY desde el servicio de
 * accesibilidad: no necesita SYSTEM_ALERT_WINDOW ni una actividad al frente (protocolo §11). Muestra
 * el motivo, hasta qué hora y los botones de llamada: llamar siempre funciona.
 */
class LockOverlay(private val context: Context) {
    private val windows = context.getSystemService(WindowManager::class.java)
    private var root: LinearLayout? = null
    private var untilText: TextView? = null

    val isShowing: Boolean get() = root != null

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), context.resources.displayMetrics).toInt()

    private fun text(value: String, sizeSp: Float, color: Int, bold: Boolean = false) = TextView(context).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTextColor(color)
        gravity = Gravity.CENTER
        if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
        setPadding(0, dp(8), 0, dp(8))
    }

    private fun dial(uri: String) {
        val intent = Intent(Intent.ACTION_DIAL, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(intent) } catch (_: Exception) {}
    }

    private fun build(): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(Color.parseColor("#0F172A"))
        setPadding(dp(32), dp(48), dp(32), dp(48))
        addView(text("🛡️", 56f, Color.WHITE))
        addView(text("Pausa de clase", 26f, Color.WHITE, bold = true))
        addView(
            text(
                "Tu docente pausó el teléfono durante la clase, dentro del horario que autorizó tu tutor. " +
                    "Aula Foco no ve tus mensajes, fotos ni apps.",
                15f,
                Color.parseColor("#CBD5E1"),
            ),
        )
        untilText = text("", 18f, Color.parseColor("#FCA5A5"), bold = true).also { addView(it) }
        addView(
            Button(context).apply {
                text = "Llamada de emergencia"
                setOnClickListener { dial("tel:911") }
            },
        )
        addView(
            Button(context).apply {
                text = "Llamar (marcador)"
                setOnClickListener { dial("tel:") }
            },
        )
    }

    fun show(decision: Decision) {
        val view = root ?: build().also { v ->
            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.OPAQUE,
            )
            windows.addView(v, params)
            root = v
        }
        val until = decision.lockedUntil
        untilText?.text = if (until != null) "Hasta las ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(until))}" else ""
        view.visibility = View.VISIBLE
    }

    fun hide() {
        root?.let { try { windows.removeView(it) } catch (_: Exception) {} }
        root = null
        untilText = null
    }
}
