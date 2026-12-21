package com.aulafoco.enforcement

import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.aulafoco.core.Decision
import java.text.DateFormat
import java.util.Date
import java.util.Locale

/**
 * Pantalla de pausa sobre otras apps. Se agrega como TYPE_ACCESSIBILITY_OVERLAY desde el servicio de
 * accesibilidad: no necesita SYSTEM_ALERT_WINDOW ni una actividad al frente (protocolo §11). Muestra
 * la identidad visual de Aula Foco, hasta qué hora rige la pausa con cuenta regresiva monotónica y
 * los botones de llamada siempre accesibles.
 */
class LockOverlay(private val context: Context) {
    private val windows = context.getSystemService(WindowManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var root: FrameLayout? = null
    private var timeCard: LinearLayout? = null
    private var untilText: TextView? = null
    private var countdownText: TextView? = null

    private var lockedUntilMs: Long? = null
    private var anchorTrustedNowMs: Long? = null
    private var anchorElapsedMs: Long = 0L

    private val countdownTick = object : Runnable {
        override fun run() {
            if (root == null) return
            updateCountdown()
            main.postDelayed(this, COUNTDOWN_INTERVAL_MS)
        }
    }

    val isShowing: Boolean get() = root != null

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), context.resources.displayMetrics).toInt()

    private fun color(resId: Int): Int = ContextCompat.getColor(context, resId)

    private fun text(
        value: CharSequence,
        sizeSp: Float,
        colorRes: Int,
        bold: Boolean = false,
        letterSpacing: Float = 0f,
    ) = TextView(context).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTextColor(color(colorRes))
        gravity = Gravity.CENTER
        if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        if (letterSpacing != 0f) this.letterSpacing = letterSpacing
    }

    private fun dial(uri: String) {
        val intent = Intent(Intent.ACTION_DIAL, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
        } catch (_: Exception) {}
    }

    private fun formatRemaining(remainingMs: Long): String {
        val totalSeconds = ((remainingMs + 999L) / 1000L).coerceAtLeast(0L)
        val hours = totalSeconds / 3600L
        val minutes = (totalSeconds % 3600L) / 60L
        val seconds = totalSeconds % 60L
        return when {
            hours > 0L -> String.format(Locale.getDefault(), "%d h %02d min", hours, minutes)
            minutes > 0L -> String.format(Locale.getDefault(), "%d min %02d s", minutes, seconds)
            else -> String.format(Locale.getDefault(), "%d s", seconds)
        }
    }

    private fun updateCountdown() {
        val until = lockedUntilMs
        val view = countdownText ?: return
        if (until == null) {
            view.visibility = View.GONE
            return
        }
        val anchor = anchorTrustedNowMs
        val nowEstimate = if (anchor != null) {
            anchor + (SystemClock.elapsedRealtime() - anchorElapsedMs).coerceAtLeast(0L)
        } else {
            System.currentTimeMillis()
        }
        val remaining = (until - nowEstimate).coerceAtLeast(0L)
        view.visibility = View.VISIBLE
        view.text = if (remaining <= 0L) {
            context.getString(R.string.aulafoco_lock_finishing)
        } else {
            context.getString(R.string.aulafoco_lock_remaining, formatRemaining(remaining))
        }
    }

    private fun build(): FrameLayout {
        val baseHoriz = dp(24)
        val baseTop = dp(32)
        val baseBottom = dp(32)

        val content = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(baseHoriz, baseTop, baseHoriz, baseBottom)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            )

            // Halo + emblema oficial de Aula Foco (sin emojis).
            addView(
                FrameLayout(context).apply {
                    background = ContextCompat.getDrawable(context, R.drawable.aulafoco_emblem_halo)
                    addView(
                        ImageView(context).apply {
                            setImageResource(R.drawable.aulafoco_emblem_dark)
                            scaleType = ImageView.ScaleType.FIT_CENTER
                            contentDescription = context.getString(R.string.aulafoco_lock_emblem_desc)
                        },
                        FrameLayout.LayoutParams(dp(74), dp(48), Gravity.CENTER),
                    )
                },
                LinearLayout.LayoutParams(dp(112), dp(112)).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    bottomMargin = dp(22)
                },
            )

            // Etiqueta de pausa.
            addView(
                LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = ContextCompat.getDrawable(context, R.drawable.aulafoco_pill_bg)
                    setPadding(dp(14), dp(6), dp(14), dp(6))
                    addView(
                        View(context).apply {
                            background = ContextCompat.getDrawable(context, R.drawable.aulafoco_dot_orange)
                        },
                        LinearLayout.LayoutParams(dp(7), dp(7)).apply { rightMargin = dp(8) },
                    )
                    addView(
                        text(
                            context.getString(R.string.aulafoco_lock_badge),
                            sizeSp = 12f,
                            colorRes = R.color.aulafoco_orange_soft_text,
                            bold = true,
                            letterSpacing = 0.06f,
                        ),
                    )
                },
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    bottomMargin = dp(12)
                },
            )

            // Título y explicación amable.
            addView(
                text(
                    context.getString(R.string.aulafoco_lock_title),
                    sizeSp = 28f,
                    colorRes = R.color.aulafoco_text_primary,
                    bold = true,
                ).apply {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        isAccessibilityHeading = true
                    }
                },
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { bottomMargin = dp(8) },
            )
            addView(
                text(
                    context.getString(R.string.aulafoco_lock_body),
                    sizeSp = 15f,
                    colorRes = R.color.aulafoco_text_secondary,
                ).apply {
                    setLineSpacing(dp(3).toFloat(), 1f)
                },
                LinearLayout.LayoutParams(dp(320).coerceAtMost(context.resources.displayMetrics.widthPixels - dp(48)), LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    bottomMargin = dp(24)
                },
            )

            // Tarjeta de horario confiable.
            val maxCardWidth = dp(340).coerceAtMost(context.resources.displayMetrics.widthPixels - dp(40))
            timeCard = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
                background = ContextCompat.getDrawable(context, R.drawable.aulafoco_overlay_card_bg)
                setPadding(dp(20), dp(20), dp(20), dp(20))
                addView(
                    text(
                        context.getString(R.string.aulafoco_lock_until_label),
                        sizeSp = 11.5f,
                        colorRes = R.color.aulafoco_text_subtle,
                        bold = true,
                        letterSpacing = 0.06f,
                    ),
                )
                untilText = text(
                    "",
                    sizeSp = 30f,
                    colorRes = R.color.aulafoco_text_primary,
                    bold = true,
                ).apply {
                    fontFeatureSettings = "tnum"
                    setPadding(0, dp(4), 0, dp(4))
                }.also { addView(it) }
                countdownText = text(
                    "",
                    sizeSp = 16f,
                    colorRes = R.color.aulafoco_orange_light,
                    bold = true,
                ).apply {
                    fontFeatureSettings = "tnum"
                }.also { addView(it) }
            }.also { card ->
                addView(
                    card,
                    LinearLayout.LayoutParams(maxCardWidth, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                        gravity = Gravity.CENTER_HORIZONTAL
                        bottomMargin = dp(24)
                    },
                )
            }

            // Botones de llamada siempre accesibles (altura táctil ≥ 54dp).
            fun callButton(labelRes: Int, descRes: Int, bgRes: Int, uri: String, heightDp: Int): View =
                LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER
                    isClickable = true
                    isFocusable = true
                    background = ContextCompat.getDrawable(context, bgRes)
                    minimumHeight = dp(heightDp)
                    setPadding(dp(20), dp(14), dp(20), dp(14))
                    contentDescription = context.getString(descRes)
                    accessibilityDelegate = object : View.AccessibilityDelegate() {
                        override fun onInitializeAccessibilityNodeInfo(
                            host: View,
                            info: android.view.accessibility.AccessibilityNodeInfo,
                        ) {
                            super.onInitializeAccessibilityNodeInfo(host, info)
                            info.className = Button::class.java.name
                        }
                    }
                    addView(
                        ImageView(context).apply {
                            setImageResource(R.drawable.aulafoco_ic_phone)
                            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                        },
                        LinearLayout.LayoutParams(dp(18), dp(18)).apply { rightMargin = dp(9) },
                    )
                    addView(
                        TextView(context).apply {
                            text = context.getString(labelRes)
                            setTextColor(color(R.color.aulafoco_text_primary))
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
                            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                        },
                    )
                    setOnClickListener { dial(uri) }
                }

            val actions = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(
                    callButton(
                        R.string.aulafoco_lock_btn_emergency,
                        R.string.aulafoco_lock_btn_emergency_desc,
                        R.drawable.aulafoco_btn_emergency_bg,
                        "tel:911",
                        54,
                    ),
                    LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                    ).apply { bottomMargin = dp(12) },
                )
                addView(
                    callButton(
                        R.string.aulafoco_lock_btn_dialer,
                        R.string.aulafoco_lock_btn_dialer_desc,
                        R.drawable.aulafoco_btn_dialer_bg,
                        "tel:",
                        52,
                    ),
                    LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                    ).apply { bottomMargin = dp(10) },
                )
                addView(
                    text(
                        context.getString(R.string.aulafoco_lock_calls_note),
                        sizeSp = 12f,
                        colorRes = R.color.aulafoco_text_subtle,
                    ),
                )
            }
            addView(
                actions,
                LinearLayout.LayoutParams(maxCardWidth, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    bottomMargin = dp(20)
                },
            )

            // Nota de privacidad.
            addView(
                text(
                    context.getString(R.string.aulafoco_lock_privacy_note),
                    sizeSp = 12f,
                    colorRes = R.color.aulafoco_text_subtle,
                ),
            )
        }

        val scroll = ScrollView(context).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
            addView(content)
        }

        return FrameLayout(context).apply {
            setBackgroundColor(color(R.color.aulafoco_midnight))
            addView(
                scroll,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                ),
            )
            // Respeta barra de estado, muesca y barra de navegación en Android edge-to-edge.
            setOnApplyWindowInsetsListener { _, insets ->
                val top: Int
                val bottom: Int
                val left: Int
                val right: Int
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    top = bars.top
                    bottom = bars.bottom
                    left = bars.left
                    right = bars.right
                } else {
                    @Suppress("DEPRECATION")
                    top = insets.systemWindowInsetTop
                    @Suppress("DEPRECATION")
                    bottom = insets.systemWindowInsetBottom
                    @Suppress("DEPRECATION")
                    left = insets.systemWindowInsetLeft
                    @Suppress("DEPRECATION")
                    right = insets.systemWindowInsetRight
                }
                content.setPadding(baseHoriz + left, baseTop + top, baseHoriz + right, baseBottom + bottom)
                insets
            }
        }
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
        lockedUntilMs = until
        anchorTrustedNowMs = decision.clock.now
        anchorElapsedMs = SystemClock.elapsedRealtime()

        if (until != null) {
            val formatted = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(until))
            untilText?.text = context.getString(R.string.aulafoco_lock_until_time, formatted)
            timeCard?.visibility = View.VISIBLE
            updateCountdown()
            main.removeCallbacks(countdownTick)
            main.postDelayed(countdownTick, COUNTDOWN_INTERVAL_MS)
        } else {
            timeCard?.visibility = View.GONE
            main.removeCallbacks(countdownTick)
        }
        view.visibility = View.VISIBLE
    }

    fun hide() {
        main.removeCallbacks(countdownTick)
        lockedUntilMs = null
        anchorTrustedNowMs = null
        root?.let { try { windows.removeView(it) } catch (_: Exception) {} }
        root = null
        timeCard = null
        untilText = null
        countdownText = null
    }

    companion object {
        private const val COUNTDOWN_INTERVAL_MS = 1_000L
    }
}
