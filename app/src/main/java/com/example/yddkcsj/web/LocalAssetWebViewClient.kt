package com.example.yddkcsj.web

import android.content.Context
import android.content.Intent
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream

class LocalAssetWebViewClient(private val context: Context) : WebViewClient() {

    override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest
    ): WebResourceResponse? {
        val url = request.url ?: return null
        if (url.host != VIRTUAL_HOST) return null

        val rawPath = url.path?.trimStart('/').orEmpty()
        if (rawPath.contains("..")) {
            return notFoundResponse()
        }

        val assetPath = resolveAssetPath(rawPath)
        return runCatching {
            val stream = context.assets.open("web/$assetPath")
            val mimeType = guessMimeType(assetPath)
            val encoding = if (isTextMime(mimeType)) "UTF-8" else null
            WebResourceResponse(
                mimeType,
                encoding,
                200,
                "OK",
                mapOf("Access-Control-Allow-Origin" to "*"),
                stream
            )
        }.getOrElse {
            notFoundResponse()
        }
    }

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest): Boolean {
        val uri = request.url ?: return false
        if (uri.host == VIRTUAL_HOST) return false
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme == "http" || scheme == "https") {
            runCatching {
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
            }
            return true
        }
        return false
    }

    private fun resolveAssetPath(rawPath: String): String {
        if (rawPath.isBlank()) return "index.html"
        val lastSegment = rawPath.substringAfterLast('/')
        return if (lastSegment.contains('.')) rawPath else "index.html"
    }

    private fun notFoundResponse(): WebResourceResponse =
        WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            emptyMap(),
            ByteArrayInputStream("Not Found".toByteArray(Charsets.UTF_8))
        )

    private fun guessMimeType(path: String): String {
        return when (path.substringAfterLast('.', "").lowercase()) {
            "html" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "ico" -> "image/x-icon"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "txt" -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    private fun isTextMime(mime: String): Boolean =
        mime.startsWith("text/") ||
            mime == "application/javascript" ||
            mime == "application/json" ||
            mime == "image/svg+xml"

    companion object {
        const val VIRTUAL_HOST = "appassets.androidplatform.net"
        const val ENTRY_URL = "https://$VIRTUAL_HOST/index.html"
    }
}
