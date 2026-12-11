package com.example.yddkcsj

import android.annotation.SuppressLint
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.example.yddkcsj.data.ChatRepository
import com.example.yddkcsj.network.AiStreamClient
import com.example.yddkcsj.web.LocalAssetWebViewClient
import com.example.yddkcsj.web.NativeBridge
import kotlin.math.max

class MainActivity : ComponentActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var repository: ChatRepository
    private val aiStreamClient = AiStreamClient()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)

        repository = ChatRepository(this)
        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                textZoom = 100
            }
        }

        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        val bridge = NativeBridge(
            context = this,
            webView = webView,
            repository = repository,
            aiStreamClient = aiStreamClient,
            onSystemBarAppearance = { isDark, bgColorHex ->
                applySystemBarAppearance(isDark, bgColorHex)
            }
        )

        webView.addJavascriptInterface(bridge, "AndroidBridge")
        webView.webViewClient = LocalAssetWebViewClient(this)
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                val msg = "${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})"
                when (consoleMessage.messageLevel()) {
                    ConsoleMessage.MessageLevel.ERROR -> Log.e("WebViewConsole", msg)
                    ConsoleMessage.MessageLevel.WARNING -> Log.w("WebViewConsole", msg)
                    else -> Log.d("WebViewConsole", msg)
                }
                return super.onConsoleMessage(consoleMessage)
            }
        }

        rootContainer.addView(webView)
        setContentView(rootContainer)

        val systemDark =
            (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        applySystemBarAppearance(systemDark, if (systemDark) "#141218" else "#FEF7FF")

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val sysBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            view.updatePadding(
                left = sysBars.left,
                top = sysBars.top,
                right = sysBars.right,
                bottom = max(sysBars.bottom, ime.bottom)
            )
            windowInsets
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    webView.evaluateJavascript(
                        "window.__onAndroidBack ? String(window.__onAndroidBack()) : 'false'"
                    ) { result ->
                        val handled = result?.trim('"') == "true"
                        if (!handled) {
                            isEnabled = false
                            onBackPressedDispatcher.onBackPressed()
                        }
                    }
                }
            }
        )

        webView.loadUrl(LocalAssetWebViewClient.ENTRY_URL)
    }

    private fun applySystemBarAppearance(isDark: Boolean, bgColorHex: String) {
        val parsedColor = runCatching { Color.parseColor(bgColorHex) }.getOrNull()
        if (parsedColor != null) {
            rootContainer.setBackgroundColor(parsedColor)
        }
        val controller = WindowCompat.getInsetsController(window, rootContainer)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
    }

    override fun onDestroy() {
        aiStreamClient.abortAll()
        webView.removeJavascriptInterface("AndroidBridge")
        webView.destroy()
        super.onDestroy()
    }
}
