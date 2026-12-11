package com.example.yddkcsj.web

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.example.yddkcsj.data.ChatRepository
import com.example.yddkcsj.network.AiStreamClient
import org.json.JSONObject

class NativeBridge(
    private val context: Context,
    private val webView: WebView,
    private val repository: ChatRepository,
    private val aiStreamClient: AiStreamClient,
    private val onSystemBarAppearance: (isDark: Boolean, bgColorHex: String) -> Unit
) {

    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun getProviders(): String = safeCall("[]") { repository.getProvidersJson() }

    @JavascriptInterface
    fun saveProvider(providerJson: String): String =
        safeCall("{}") { repository.saveProviderJson(providerJson) }

    @JavascriptInterface
    fun deleteProvider(id: String): Boolean =
        safeCall(false) { repository.deleteProvider(id) }

    @JavascriptInterface
    fun getSessions(): String = safeCall("[]") { repository.getSessionsJson() }

    @JavascriptInterface
    fun createSession(sessionJson: String): String =
        safeCall("{}") { repository.createSessionJson(sessionJson) }

    @JavascriptInterface
    fun updateSession(sessionJson: String): String =
        safeCall("{}") { repository.updateSessionJson(sessionJson) }

    @JavascriptInterface
    fun deleteSession(id: String): Boolean =
        safeCall(false) { repository.deleteSession(id) }

    @JavascriptInterface
    fun getMessages(sessionId: String): String =
        safeCall("[]") { repository.getMessagesJson(sessionId) }

    @JavascriptInterface
    fun addMessage(messageJson: String): String =
        safeCall("{}") { repository.addMessageJson(messageJson) }

    @JavascriptInterface
    fun updateMessage(messageJson: String): String =
        safeCall("{}") { repository.updateMessageJson(messageJson) }

    @JavascriptInterface
    fun deleteMessage(id: String): Boolean =
        safeCall(false) { repository.deleteMessage(id) }

    @JavascriptInterface
    fun clearSessionMessages(sessionId: String): Boolean =
        safeCall(false) { repository.clearSessionMessages(sessionId) }

    @JavascriptInterface
    fun getSettings(): String = safeCall("{}") { repository.getSettingsJson() }

    @JavascriptInterface
    fun saveSetting(key: String, value: String): Boolean =
        safeCall(false) { repository.saveSetting(key, value) }

    @JavascriptInterface
    fun getDbStats(): String = safeCall("{}") { repository.getDbStatsJson(context) }

    @JavascriptInterface
    fun exportAllJson(): String = safeCall("{}") { repository.exportAllJson() }

    @JavascriptInterface
    fun getPendingSync(): String = safeCall("{}") { repository.getPendingSyncJson() }

    @JavascriptInterface
    fun markSynced(idsJson: String): Boolean =
        safeCall(false) { repository.markSyncedJson(idsJson) }

    @JavascriptInterface
    fun applyRemoteSync(payloadJson: String): String =
        safeCall("{}") { repository.applyRemoteSyncJson(payloadJson) }

    @JavascriptInterface
    fun startChatStream(requestId: String, payloadJson: String) {
        aiStreamClient.startChatStream(requestId, payloadJson) { event ->
            emitEvent(event)
        }
    }

    @JavascriptInterface
    fun abortChatStream(requestId: String) {
        aiStreamClient.abortStream(requestId)
    }

    @JavascriptInterface
    fun fetchModels(requestId: String, baseUrl: String, apiKey: String) {
        aiStreamClient.fetchModels(requestId, baseUrl, apiKey) { event ->
            emitEvent(event)
        }
    }

    @JavascriptInterface
    fun copyText(text: String): Boolean {
        return runCatching {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("ai_chat", text))
            true
        }.getOrDefault(false)
    }

    @JavascriptInterface
    fun setSystemBarAppearance(isDark: Boolean, bgColorHex: String) {
        mainHandler.post {
            onSystemBarAppearance(isDark, bgColorHex)
        }
    }

    private fun emitEvent(event: JSONObject) {
        val quoted = JSONObject.quote(event.toString())
        mainHandler.post {
            webView.evaluateJavascript(
                "window.__onNativeEvent && window.__onNativeEvent($quoted)",
                null
            )
        }
    }

    private inline fun <T> safeCall(fallback: T, block: () -> T): T {
        return runCatching(block).getOrDefault(fallback)
    }
}
