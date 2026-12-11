package com.example.yddkcsj.network

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class AiStreamClient {

    private data class ActiveCall(
        val connection: HttpURLConnection,
        val cancelled: AtomicBoolean = AtomicBoolean(false)
    )

    private val executor = Executors.newCachedThreadPool()
    private val activeCalls = ConcurrentHashMap<String, ActiveCall>()

    fun startChatStream(
        requestId: String,
        payloadJson: String,
        onEvent: (JSONObject) -> Unit
    ) {
        executor.execute {
            var conn: HttpURLConnection? = null
            var activeCall: ActiveCall? = null
            try {
                val payload = JSONObject(payloadJson)
                val baseUrl = payload.optString("baseUrl", "").trim()
                val apiKey = payload.optString("apiKey", "").trim()
                val model = payload.optString("model", "").trim()
                val messages = payload.optJSONArray("messages") ?: JSONArray()
                val temperature = payload.optDouble("temperature", 0.7)
                val stream = payload.optBoolean("stream", true)

                if (baseUrl.isBlank() || model.isBlank()) {
                    onEvent(errorEvent(requestId, "Base URL 和模型名称不能为空"))
                    return@execute
                }

                val targetUrl = normalizeChatUrl(baseUrl)
                conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 20_000
                    readTimeout = 120_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("Accept", "text/event-stream, application/json")
                    if (apiKey.isNotBlank()) {
                        setRequestProperty("Authorization", "Bearer $apiKey")
                    }
                }
                activeCall = ActiveCall(conn).also { activeCalls[requestId] = it }

                val bodyJson = JSONObject().apply {
                    put("model", model)
                    put("messages", messages)
                    put("temperature", temperature)
                    put("stream", stream)
                }.toString()

                conn.outputStream.use { os ->
                    os.write(bodyJson.toByteArray(Charsets.UTF_8))
                }

                val code = conn.responseCode
                if (code !in 200..299) {
                    val errText = readAll(conn.errorStream ?: conn.inputStream)
                    if (activeCall.cancelled.get()) {
                        onEvent(doneEvent(requestId, aborted = true))
                    } else {
                        onEvent(errorEvent(requestId, "HTTP $code: ${errText.take(500)}"))
                    }
                    return@execute
                }

                val contentType = conn.contentType?.lowercase() ?: ""
                if (stream && (contentType.contains("text/event-stream") || contentType.isBlank())) {
                    readSseStream(requestId, conn.inputStream, activeCall.cancelled, onEvent)
                } else {
                    val raw = readAll(conn.inputStream)
                    if (raw.trimStart().startsWith("data:")) {
                        readSseText(requestId, raw, activeCall.cancelled, onEvent)
                    } else {
                        emitNonStreamingResponse(requestId, raw, onEvent)
                    }
                }

                onEvent(doneEvent(requestId, aborted = activeCall.cancelled.get()))
            } catch (e: Exception) {
                if (activeCall?.cancelled?.get() == true) {
                    onEvent(doneEvent(requestId, aborted = true))
                } else {
                    onEvent(errorEvent(requestId, e.message ?: e.javaClass.simpleName))
                }
            } finally {
                activeCalls.remove(requestId)
                runCatching { conn?.disconnect() }
            }
        }
    }

    fun fetchModels(
        requestId: String,
        baseUrl: String,
        apiKey: String,
        onEvent: (JSONObject) -> Unit
    ) {
        executor.execute {
            var conn: HttpURLConnection? = null
            try {
                if (baseUrl.isBlank()) {
                    onEvent(errorEvent(requestId, "请先填写 Base URL"))
                    return@execute
                }
                val targetUrl = normalizeModelsUrl(baseUrl)
                conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 20_000
                    setRequestProperty("Accept", "application/json")
                    if (apiKey.isNotBlank()) {
                        setRequestProperty("Authorization", "Bearer ${apiKey.trim()}")
                    }
                }

                val code = conn.responseCode
                val body = readAll(if (code in 200..299) conn.inputStream else conn.errorStream)
                if (code !in 200..299) {
                    onEvent(errorEvent(requestId, "HTTP $code: ${body.take(400)}"))
                    return@execute
                }

                val root = JSONObject(body)
                val data = root.optJSONArray("data") ?: JSONArray()
                val ids = mutableListOf<String>()
                for (i in 0 until data.length()) {
                    val id = data.optJSONObject(i)?.optString("id", "").orEmpty()
                    if (id.isNotBlank()) ids.add(id)
                }
                ids.sort()

                onEvent(
                    JSONObject().apply {
                        put("type", "models")
                        put("requestId", requestId)
                        put("models", JSONArray(ids))
                    }
                )
            } catch (e: Exception) {
                onEvent(errorEvent(requestId, e.message ?: e.javaClass.simpleName))
            } finally {
                runCatching { conn?.disconnect() }
            }
        }
    }

    fun abortStream(requestId: String) {
        activeCalls[requestId]?.let { call ->
            call.cancelled.set(true)
            runCatching { call.connection.disconnect() }
        }
    }

    fun abortAll() {
        activeCalls.keys.toList().forEach { abortStream(it) }
    }

    private fun readSseStream(
        requestId: String,
        inputStream: InputStream,
        cancelled: AtomicBoolean,
        onEvent: (JSONObject) -> Unit
    ) {
        BufferedReader(InputStreamReader(inputStream, Charsets.UTF_8)).use { reader ->
            var line: String?
            while (!cancelled.get()) {
                line = reader.readLine() ?: break
                if (processSseLine(requestId, line, onEvent)) {
                    break
                }
            }
        }
    }

    private fun readSseText(
        requestId: String,
        raw: String,
        cancelled: AtomicBoolean,
        onEvent: (JSONObject) -> Unit
    ) {
        for (line in raw.lineSequence()) {
            if (cancelled.get()) break
            if (processSseLine(requestId, line, onEvent)) break
        }
    }

    private fun processSseLine(
        requestId: String,
        rawLine: String,
        onEvent: (JSONObject) -> Unit
    ): Boolean {
        val line = rawLine.trim()
        if (!line.startsWith("data:")) return false
        val data = line.removePrefix("data:").trim()
        if (data.isEmpty()) return false
        if (data == "[DONE]") return true

        val json = runCatching { JSONObject(data) }.getOrNull() ?: return false
        json.optJSONObject("error")?.let { err ->
            val msg = err.optString("message", err.toString())
            onEvent(errorEvent(requestId, msg))
            return true
        }

        val choices = json.optJSONArray("choices") ?: return false
        if (choices.length() == 0) return false
        val first = choices.optJSONObject(0) ?: return false
        val delta = first.optJSONObject("delta") ?: first.optJSONObject("message") ?: return false

        val reasoning = delta.optString("reasoning_content", "")
            .ifEmpty { delta.optString("reasoning", "") }
        if (reasoning.isNotEmpty()) {
            onEvent(
                JSONObject().apply {
                    put("type", "reasoning")
                    put("requestId", requestId)
                    put("content", reasoning)
                }
            )
        }

        val content = delta.optString("content", "")
        if (content.isNotEmpty()) {
            onEvent(
                JSONObject().apply {
                    put("type", "chunk")
                    put("requestId", requestId)
                    put("content", content)
                }
            )
        }
        return false
    }

    private fun emitNonStreamingResponse(
        requestId: String,
        raw: String,
        onEvent: (JSONObject) -> Unit
    ) {
        val root = JSONObject(raw)
        val choices = root.optJSONArray("choices") ?: return
        if (choices.length() == 0) return
        val message = choices.optJSONObject(0)?.optJSONObject("message") ?: return

        val reasoning = message.optString("reasoning_content", "")
            .ifEmpty { message.optString("reasoning", "") }
        if (reasoning.isNotEmpty()) {
            onEvent(
                JSONObject().apply {
                    put("type", "reasoning")
                    put("requestId", requestId)
                    put("content", reasoning)
                }
            )
        }

        val content = message.optString("content", "")
        if (content.isNotEmpty()) {
            onEvent(
                JSONObject().apply {
                    put("type", "chunk")
                    put("requestId", requestId)
                    put("content", content)
                }
            )
        }
    }

    private fun readAll(stream: InputStream?): String {
        if (stream == null) return ""
        return BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
    }

    private fun doneEvent(requestId: String, aborted: Boolean): JSONObject =
        JSONObject().apply {
            put("type", "done")
            put("requestId", requestId)
            put("aborted", aborted)
        }

    private fun errorEvent(requestId: String, message: String): JSONObject =
        JSONObject().apply {
            put("type", "error")
            put("requestId", requestId)
            put("message", message)
        }

    companion object {
        fun normalizeChatUrl(baseUrl: String): String {
            val trimmed = baseUrl.trim().trimEnd('/')
            return if (trimmed.endsWith("/chat/completions")) {
                trimmed
            } else {
                "$trimmed/chat/completions"
            }
        }

        fun normalizeModelsUrl(baseUrl: String): String {
            var trimmed = baseUrl.trim().trimEnd('/')
            if (trimmed.endsWith("/chat/completions")) {
                trimmed = trimmed.removeSuffix("/chat/completions").trimEnd('/')
            }
            return "$trimmed/models"
        }
    }
}
