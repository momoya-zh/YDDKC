package com.example.yddkcsj.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

class ChatRepository(context: Context) {

    private val dbHelper = ChatDatabaseHelper(context.applicationContext)
    private val lock = Any()

    init {
        recoverInterruptedStreams()
    }

    private fun recoverInterruptedStreams() = synchronized(lock) {
        val db = dbHelper.writableDatabase
        val now = System.currentTimeMillis()
        db.execSQL(
            """
            UPDATE messages
            SET content = CASE WHEN content = '' THEN '（生成已中断）' ELSE content END,
                status = 'done',
                sync_status = 0,
                updated_at = ?
            WHERE status = 'streaming' AND is_deleted = 0
            """.trimIndent(),
            arrayOf(now)
        )
    }

    fun getProvidersJson(): String = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val arr = JSONArray()
        db.rawQuery(
            """
            SELECT id, name, base_url, api_key, model, system_prompt, temperature, max_context,
                   is_default, remote_id, sync_status, created_at, updated_at
            FROM providers
            WHERE is_deleted = 0
            ORDER BY is_default DESC, updated_at DESC
            """.trimIndent(),
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                arr.put(
                    JSONObject().apply {
                        put("id", cursor.getString(0))
                        put("name", cursor.getString(1))
                        put("baseUrl", cursor.getString(2))
                        put("apiKey", cursor.getString(3))
                        put("model", cursor.getString(4))
                        put("systemPrompt", cursor.getString(5))
                        put("temperature", cursor.getDouble(6))
                        put("maxContext", cursor.getInt(7))
                        put("isDefault", cursor.getInt(8) == 1)
                        put("remoteId", if (cursor.isNull(9)) JSONObject.NULL else cursor.getString(9))
                        put("syncStatus", cursor.getInt(10))
                        put("createdAt", cursor.getLong(11))
                        put("updatedAt", cursor.getLong(12))
                    }
                )
            }
        }
        arr.toString()
    }

    fun saveProviderJson(providerJson: String): String = synchronized(lock) {
        val obj = JSONObject(providerJson)
        val now = System.currentTimeMillis()
        val id = obj.optString("id").ifBlank { UUID.randomUUID().toString() }
        val name = obj.optString("name", "Custom Provider")
        val baseUrl = obj.optString("baseUrl", "")
        val apiKey = obj.optString("apiKey", "")
        val model = obj.optString("model", "")
        val systemPrompt = obj.optString("systemPrompt", "")
        val temperature = obj.optDouble("temperature", 0.7)
        val maxContext = obj.optInt("maxContext", 20)
        var isDefault = obj.optBoolean("isDefault", false)
        val createdAt = obj.optLong("createdAt", now).let { if (it <= 0L) now else it }

        val db = dbHelper.writableDatabase
        db.beginTransaction()
        try {
            val hasAnyDefault = hasDefaultProvider(db, excludeId = id)
            if (!hasAnyDefault && !isDefault) {
                isDefault = true
            }
            if (isDefault) {
                val resetValues = ContentValues().apply {
                    put("is_default", 0)
                    put("sync_status", 0)
                    put("updated_at", now)
                }
                db.update("providers", resetValues, "id != ? AND is_deleted = 0 AND is_default = 1", arrayOf(id))
            }

            val values = ContentValues().apply {
                put("id", id)
                put("name", name)
                put("base_url", baseUrl)
                put("api_key", apiKey)
                put("model", model)
                put("system_prompt", systemPrompt)
                put("temperature", temperature)
                put("max_context", maxContext)
                put("is_default", if (isDefault) 1 else 0)
                put("is_deleted", 0)
                put("sync_status", 0)
                put("created_at", createdAt)
                put("updated_at", now)
            }
            db.insertWithOnConflict("providers", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }

        JSONObject().apply {
            put("id", id)
            put("name", name)
            put("baseUrl", baseUrl)
            put("apiKey", apiKey)
            put("model", model)
            put("systemPrompt", systemPrompt)
            put("temperature", temperature)
            put("maxContext", maxContext)
            put("isDefault", isDefault)
            put("syncStatus", 0)
            put("createdAt", createdAt)
            put("updatedAt", now)
        }.toString()
    }

    fun deleteProvider(id: String): Boolean = synchronized(lock) {
        val db = dbHelper.writableDatabase
        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
            val wasDefault = db.rawQuery(
                "SELECT is_default FROM providers WHERE id = ? AND is_deleted = 0",
                arrayOf(id)
            ).use { c -> if (c.moveToFirst()) c.getInt(0) == 1 else false }

            val delValues = ContentValues().apply {
                put("is_deleted", 1)
                put("is_default", 0)
                put("sync_status", 0)
                put("updated_at", now)
            }
            val deleted = db.update("providers", delValues, "id = ? AND is_deleted = 0", arrayOf(id)) > 0
            if (deleted && wasDefault) {
                db.rawQuery(
                    "SELECT id FROM providers WHERE is_deleted = 0 ORDER BY updated_at DESC LIMIT 1",
                    null
                ).use { c ->
                    if (c.moveToFirst()) {
                        val nextId = c.getString(0)
                        val cv = ContentValues().apply {
                            put("is_default", 1)
                            put("sync_status", 0)
                            put("updated_at", now)
                        }
                        db.update("providers", cv, "id = ?", arrayOf(nextId))
                    }
                }
            }
            db.setTransactionSuccessful()
            deleted
        } finally {
            db.endTransaction()
        }
    }

    fun getSessionsJson(): String = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val arr = JSONArray()
        db.rawQuery(
            """
            SELECT s.id, s.title, s.provider_id, s.model, s.system_prompt, s.remote_id,
                   s.sync_status, s.created_at, s.updated_at,
                   (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id AND m.is_deleted = 0) AS msg_count
            FROM sessions s
            WHERE s.is_deleted = 0
            ORDER BY s.updated_at DESC
            """.trimIndent(),
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                arr.put(
                    JSONObject().apply {
                        put("id", cursor.getString(0))
                        put("title", cursor.getString(1))
                        put("providerId", if (cursor.isNull(2)) "" else cursor.getString(2))
                        put("model", cursor.getString(3))
                        put("systemPrompt", cursor.getString(4))
                        put("remoteId", if (cursor.isNull(5)) JSONObject.NULL else cursor.getString(5))
                        put("syncStatus", cursor.getInt(6))
                        put("createdAt", cursor.getLong(7))
                        put("updatedAt", cursor.getLong(8))
                        put("messageCount", cursor.getInt(9))
                    }
                )
            }
        }
        arr.toString()
    }

    fun createSessionJson(sessionJson: String): String = synchronized(lock) {
        val obj = JSONObject(sessionJson)
        val now = System.currentTimeMillis()
        val id = obj.optString("id").ifBlank { UUID.randomUUID().toString() }
        val title = obj.optString("title", "新对话")
        val providerId = obj.optString("providerId", "")
        val model = obj.optString("model", "")
        val systemPrompt = obj.optString("systemPrompt", "")

        val values = ContentValues().apply {
            put("id", id)
            put("title", title)
            put("provider_id", providerId)
            put("model", model)
            put("system_prompt", systemPrompt)
            put("is_deleted", 0)
            put("sync_status", 0)
            put("created_at", now)
            put("updated_at", now)
        }
        dbHelper.writableDatabase.insertWithOnConflict(
            "sessions",
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )

        JSONObject().apply {
            put("id", id)
            put("title", title)
            put("providerId", providerId)
            put("model", model)
            put("systemPrompt", systemPrompt)
            put("syncStatus", 0)
            put("createdAt", now)
            put("updatedAt", now)
            put("messageCount", 0)
        }.toString()
    }

    fun updateSessionJson(sessionJson: String): String = synchronized(lock) {
        val obj = JSONObject(sessionJson)
        val id = obj.getString("id")
        val now = System.currentTimeMillis()
        val values = ContentValues().apply {
            if (obj.has("title")) put("title", obj.getString("title"))
            if (obj.has("providerId")) put("provider_id", obj.optString("providerId", ""))
            if (obj.has("model")) put("model", obj.optString("model", ""))
            if (obj.has("systemPrompt")) put("system_prompt", obj.optString("systemPrompt", ""))
            put("sync_status", 0)
            put("updated_at", now)
        }
        dbHelper.writableDatabase.update("sessions", values, "id = ?", arrayOf(id))
        obj.put("updatedAt", now)
        obj.toString()
    }

    fun deleteSession(id: String): Boolean = synchronized(lock) {
        val db = dbHelper.writableDatabase
        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
            val sessionValues = ContentValues().apply {
                put("is_deleted", 1)
                put("sync_status", 0)
                put("updated_at", now)
            }
            val deleted = db.update("sessions", sessionValues, "id = ? AND is_deleted = 0", arrayOf(id)) > 0

            val msgValues = ContentValues().apply {
                put("is_deleted", 1)
                put("sync_status", 0)
                put("updated_at", now)
            }
            db.update("messages", msgValues, "session_id = ? AND is_deleted = 0", arrayOf(id))

            db.setTransactionSuccessful()
            deleted
        } finally {
            db.endTransaction()
        }
    }

    fun getMessagesJson(sessionId: String): String = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val arr = JSONArray()
        db.rawQuery(
            """
            SELECT id, session_id, role, content, reasoning, status, remote_id, sync_status, created_at, updated_at
            FROM messages
            WHERE session_id = ? AND is_deleted = 0
            ORDER BY created_at ASC, rowid ASC
            """.trimIndent(),
            arrayOf(sessionId)
        ).use { cursor ->
            while (cursor.moveToNext()) {
                arr.put(
                    JSONObject().apply {
                        put("id", cursor.getString(0))
                        put("sessionId", cursor.getString(1))
                        put("role", cursor.getString(2))
                        put("content", cursor.getString(3))
                        put("reasoning", cursor.getString(4))
                        put("status", cursor.getString(5))
                        put("remoteId", if (cursor.isNull(6)) JSONObject.NULL else cursor.getString(6))
                        put("syncStatus", cursor.getInt(7))
                        put("createdAt", cursor.getLong(8))
                        put("updatedAt", cursor.getLong(9))
                    }
                )
            }
        }
        arr.toString()
    }

    fun addMessageJson(messageJson: String): String = synchronized(lock) {
        val obj = JSONObject(messageJson)
        val now = System.currentTimeMillis()
        val id = obj.optString("id").ifBlank { UUID.randomUUID().toString() }
        val sessionId = obj.getString("sessionId")
        val role = obj.getString("role")
        val content = obj.optString("content", "")
        val reasoning = obj.optString("reasoning", "")
        val status = obj.optString("status", "done")
        val createdAt = obj.optLong("createdAt", now).let { if (it <= 0L) now else it }

        val db = dbHelper.writableDatabase
        db.beginTransaction()
        try {
            val values = ContentValues().apply {
                put("id", id)
                put("session_id", sessionId)
                put("role", role)
                put("content", content)
                put("reasoning", reasoning)
                put("status", status)
                put("is_deleted", 0)
                put("sync_status", 0)
                put("created_at", createdAt)
                put("updated_at", createdAt)
            }
            db.insertWithOnConflict("messages", null, values, SQLiteDatabase.CONFLICT_REPLACE)

            val sessionUpdate = ContentValues().apply {
                put("updated_at", now)
                put("sync_status", 0)
            }
            db.update("sessions", sessionUpdate, "id = ?", arrayOf(sessionId))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }

        JSONObject().apply {
            put("id", id)
            put("sessionId", sessionId)
            put("role", role)
            put("content", content)
            put("reasoning", reasoning)
            put("status", status)
            put("syncStatus", 0)
            put("createdAt", createdAt)
            put("updatedAt", createdAt)
        }.toString()
    }

    fun updateMessageJson(messageJson: String): String = synchronized(lock) {
        val obj = JSONObject(messageJson)
        val id = obj.getString("id")
        val now = System.currentTimeMillis()
        val db = dbHelper.writableDatabase
        db.beginTransaction()
        try {
            val values = ContentValues().apply {
                if (obj.has("content")) put("content", obj.getString("content"))
                if (obj.has("reasoning")) put("reasoning", obj.getString("reasoning"))
                if (obj.has("status")) put("status", obj.getString("status"))
                put("sync_status", 0)
                put("updated_at", now)
            }
            db.update("messages", values, "id = ?", arrayOf(id))

            val sessionId = obj.optString("sessionId", "")
            if (sessionId.isNotBlank()) {
                val sessionUpdate = ContentValues().apply {
                    put("updated_at", now)
                    put("sync_status", 0)
                }
                db.update("sessions", sessionUpdate, "id = ?", arrayOf(sessionId))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        obj.toString()
    }

    fun deleteMessage(id: String): Boolean = synchronized(lock) {
        val now = System.currentTimeMillis()
        val values = ContentValues().apply {
            put("is_deleted", 1)
            put("sync_status", 0)
            put("updated_at", now)
        }
        dbHelper.writableDatabase.update("messages", values, "id = ? AND is_deleted = 0", arrayOf(id)) > 0
    }

    fun clearSessionMessages(sessionId: String): Boolean = synchronized(lock) {
        val now = System.currentTimeMillis()
        val values = ContentValues().apply {
            put("is_deleted", 1)
            put("sync_status", 0)
            put("updated_at", now)
        }
        dbHelper.writableDatabase.update("messages", values, "session_id = ? AND is_deleted = 0", arrayOf(sessionId)) >= 0
    }

    fun getSettingsJson(): String = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val obj = JSONObject()
        db.rawQuery("SELECT key, value FROM app_settings", null).use { cursor ->
            while (cursor.moveToNext()) {
                obj.put(cursor.getString(0), cursor.getString(1))
            }
        }
        obj.toString()
    }

    fun saveSetting(key: String, value: String): Boolean = synchronized(lock) {
        val values = ContentValues().apply {
            put("key", key)
            put("value", value)
            put("updated_at", System.currentTimeMillis())
        }
        dbHelper.writableDatabase.insertWithOnConflict(
            "app_settings",
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        ) != -1L
    }

    fun getDbStatsJson(context: Context): String = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val providerCount = queryCount(db, "SELECT COUNT(*) FROM providers WHERE is_deleted = 0")
        val sessionCount = queryCount(db, "SELECT COUNT(*) FROM sessions WHERE is_deleted = 0")
        val messageCount = queryCount(db, "SELECT COUNT(*) FROM messages WHERE is_deleted = 0")
        val pendingSync = queryCount(db, "SELECT COUNT(*) FROM providers WHERE sync_status = 0") +
            queryCount(db, "SELECT COUNT(*) FROM sessions WHERE sync_status = 0") +
            queryCount(db, "SELECT COUNT(*) FROM messages WHERE sync_status = 0 AND status != 'streaming'")

        JSONObject().apply {
            put("engine", "Android SQLite")
            put("dbName", ChatDatabaseHelper.DB_NAME)
            put("dbPath", context.getDatabasePath(ChatDatabaseHelper.DB_NAME).absolutePath)
            put("dbVersion", ChatDatabaseHelper.DB_VERSION)
            put("providerCount", providerCount)
            put("sessionCount", sessionCount)
            put("messageCount", messageCount)
            put("pendingSyncCount", pendingSync)
        }.toString()
    }

    fun exportAllJson(): String = synchronized(lock) {
        val providers = JSONArray(getProvidersJson())
        for (i in 0 until providers.length()) {
            val item = providers.getJSONObject(i)
            val key = item.optString("apiKey", "")
            if (key.isNotBlank()) {
                item.put("apiKey", "***")
            }
        }
        val sessions = JSONArray(getSessionsJson())
        val messages = JSONArray()
        val db = dbHelper.readableDatabase
        db.rawQuery(
            "SELECT id, session_id, role, content, reasoning, status, created_at FROM messages WHERE is_deleted = 0 ORDER BY created_at ASC",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                messages.put(
                    JSONObject().apply {
                        put("id", cursor.getString(0))
                        put("sessionId", cursor.getString(1))
                        put("role", cursor.getString(2))
                        put("content", cursor.getString(3))
                        put("reasoning", cursor.getString(4))
                        put("status", cursor.getString(5))
                        put("createdAt", cursor.getLong(6))
                    }
                )
            }
        }

        JSONObject().apply {
            put("exportedAt", System.currentTimeMillis())
            put("version", ChatDatabaseHelper.DB_VERSION)
            put("providers", providers)
            put("sessions", sessions)
            put("messages", messages)
            put("settings", JSONObject(getSettingsJson()))
        }.toString(2)
    }

    /**
     * Returns rows with sync_status = 0. API keys are intentionally omitted (never leave the device).
     * Parent sessions of pending messages are always included so the server never sees orphan messages.
     */
    fun getPendingSyncJson(): String = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val providers = JSONArray()
        val sessions = JSONArray()
        val messages = JSONArray()

        db.rawQuery(
            """
            SELECT id, name, base_url, model, system_prompt, temperature, max_context,
                   is_default, is_deleted, created_at, updated_at
            FROM providers WHERE sync_status = 0
            """.trimIndent(),
            null
        ).use { c ->
            while (c.moveToNext()) {
                providers.put(
                    JSONObject().apply {
                        put("id", c.getString(0))
                        put("name", c.getString(1))
                        put("baseUrl", c.getString(2))
                        put("model", c.getString(3))
                        put("systemPrompt", c.getString(4))
                        put("temperature", c.getDouble(5))
                        put("maxContext", c.getInt(6))
                        put("isDefault", c.getInt(7) == 1)
                        put("isDeleted", c.getInt(8) == 1)
                        put("createdAt", c.getLong(9))
                        put("updatedAt", c.getLong(10))
                    }
                )
            }
        }

        db.rawQuery(
            """
            SELECT id, title, provider_id, model, system_prompt, is_deleted, created_at, updated_at
            FROM sessions
            WHERE sync_status = 0
               OR id IN (SELECT DISTINCT session_id FROM messages WHERE sync_status = 0 AND status != 'streaming')
            """.trimIndent(),
            null
        ).use { c ->
            while (c.moveToNext()) {
                sessions.put(
                    JSONObject().apply {
                        put("id", c.getString(0))
                        put("title", c.getString(1))
                        put("providerId", if (c.isNull(2)) "" else c.getString(2))
                        put("model", c.getString(3))
                        put("systemPrompt", c.getString(4))
                        put("isDeleted", c.getInt(5) == 1)
                        put("createdAt", c.getLong(6))
                        put("updatedAt", c.getLong(7))
                    }
                )
            }
        }

        db.rawQuery(
            """
            SELECT id, session_id, role, content, reasoning, status, is_deleted, created_at, updated_at
            FROM messages WHERE sync_status = 0 AND status != 'streaming'
            ORDER BY created_at ASC
            """.trimIndent(),
            null
        ).use { c ->
            while (c.moveToNext()) {
                messages.put(
                    JSONObject().apply {
                        put("id", c.getString(0))
                        put("sessionId", c.getString(1))
                        put("role", c.getString(2))
                        put("content", c.getString(3))
                        put("reasoning", c.getString(4))
                        put("status", c.getString(5))
                        put("isDeleted", c.getInt(6) == 1)
                        put("createdAt", c.getLong(7))
                        put("updatedAt", c.getLong(8))
                    }
                )
            }
        }

        JSONObject().apply {
            put("providers", providers)
            put("sessions", sessions)
            put("messages", messages)
        }.toString()
    }

    fun markSyncedJson(idsJson: String): Boolean = synchronized(lock) {
        val obj = JSONObject(idsJson)
        val db = dbHelper.writableDatabase
        db.beginTransaction()
        try {
            markTable(db, "providers", obj.optJSONArray("providerIds"))
            markTable(db, "sessions", obj.optJSONArray("sessionIds"))
            markTable(db, "messages", obj.optJSONArray("messageIds"))
            db.setTransactionSuccessful()
            true
        } finally {
            db.endTransaction()
        }
    }

    /**
     * Merge server data into local SQLite. Existing local API keys are preserved.
     * Soft-deleted remote rows delete the local row.
     */
    fun applyRemoteSyncJson(payloadJson: String): String = synchronized(lock) {
        val obj = JSONObject(payloadJson)
        val providers = obj.optJSONArray("providers") ?: JSONArray()
        val sessions = obj.optJSONArray("sessions") ?: JSONArray()
        val messages = obj.optJSONArray("messages") ?: JSONArray()
        var providersMerged = 0
        var sessionsMerged = 0
        var messagesMerged = 0

        val db = dbHelper.writableDatabase
        db.beginTransaction()
        try {
            for (i in 0 until providers.length()) {
                val r = providers.getJSONObject(i)
                val id = r.getString("id")
                val remoteUpdated = r.optLong("updatedAt", 0L)
                var localUpdated = -1L
                var localIsDeleted = 0
                db.rawQuery(
                    "SELECT updated_at, is_deleted FROM providers WHERE id = ?", arrayOf(id)
                ).use { c ->
                    if (c.moveToFirst()) {
                        localUpdated = c.getLong(0)
                        localIsDeleted = c.getInt(1)
                    }
                }

                if (localUpdated >= 0 && remoteUpdated < localUpdated) continue

                if (r.optBoolean("isDeleted", false)) {
                    if (localUpdated >= 0) {
                        val delValues = ContentValues().apply {
                            put("is_deleted", 1)
                            put("is_default", 0)
                            put("sync_status", 1)
                            put("updated_at", remoteUpdated)
                        }
                        db.update("providers", delValues, "id = ?", arrayOf(id))
                        if (localIsDeleted == 0) providersMerged++
                    }
                    continue
                }

                val values = ContentValues().apply {
                    put("name", r.optString("name", "Custom Provider"))
                    put("base_url", r.optString("baseUrl", ""))
                    put("model", r.optString("model", ""))
                    put("system_prompt", r.optString("systemPrompt", ""))
                    put("temperature", r.optDouble("temperature", 0.7))
                    put("max_context", r.optInt("maxContext", 20))
                    put("is_deleted", 0)
                    put("sync_status", 1)
                    put("updated_at", remoteUpdated)
                }
                if (localUpdated >= 0) {
                    db.update("providers", values, "id = ?", arrayOf(id))
                } else {
                    values.put("id", id)
                    values.put("api_key", "")
                    values.put("is_default", if (r.optBoolean("isDefault", false)) 1 else 0)
                    values.put("created_at", r.optLong("createdAt", remoteUpdated))
                    db.insert("providers", null, values)
                }
                providersMerged++
            }

            normalizeDefaultProvider(db)

            for (i in 0 until sessions.length()) {
                val r = sessions.getJSONObject(i)
                val id = r.getString("id")
                val remoteUpdated = r.optLong("updatedAt", 0L)
                var localUpdated = -1L
                var localIsDeleted = 0
                db.rawQuery(
                    "SELECT updated_at, is_deleted FROM sessions WHERE id = ?", arrayOf(id)
                ).use { c ->
                    if (c.moveToFirst()) {
                        localUpdated = c.getLong(0)
                        localIsDeleted = c.getInt(1)
                    }
                }

                if (localUpdated >= 0 && remoteUpdated < localUpdated) continue

                if (r.optBoolean("isDeleted", false)) {
                    if (localUpdated >= 0) {
                        val delSession = ContentValues().apply {
                            put("is_deleted", 1)
                            put("sync_status", 1)
                            put("updated_at", remoteUpdated)
                        }
                        db.update("sessions", delSession, "id = ?", arrayOf(id))
                        val delMsgs = ContentValues().apply {
                            put("is_deleted", 1)
                            put("sync_status", 1)
                            put("updated_at", remoteUpdated)
                        }
                        db.update(
                            "messages",
                            delMsgs,
                            "session_id = ? AND is_deleted = 0 AND updated_at <= ?",
                            arrayOf(id, remoteUpdated.toString())
                        )
                        if (localIsDeleted == 0) sessionsMerged++
                    }
                    continue
                }

                val values = ContentValues().apply {
                    put("title", r.optString("title", "新对话"))
                    put("provider_id", r.optString("providerId", ""))
                    put("model", r.optString("model", ""))
                    put("system_prompt", r.optString("systemPrompt", ""))
                    put("is_deleted", 0)
                    put("sync_status", 1)
                    put("updated_at", remoteUpdated)
                }
                if (localUpdated >= 0) {
                    db.update("sessions", values, "id = ?", arrayOf(id))
                } else {
                    values.put("id", id)
                    values.put("created_at", r.optLong("createdAt", remoteUpdated))
                    db.insert("sessions", null, values)
                }
                sessionsMerged++
            }

            for (i in 0 until messages.length()) {
                val r = messages.getJSONObject(i)
                val id = r.getString("id")
                val remoteUpdated = r.optLong("updatedAt", r.optLong("createdAt", 0L))
                var localUpdated = -1L
                var localIsDeleted = 0
                db.rawQuery(
                    "SELECT updated_at, is_deleted FROM messages WHERE id = ?", arrayOf(id)
                ).use { c ->
                    if (c.moveToFirst()) {
                        localUpdated = c.getLong(0)
                        localIsDeleted = c.getInt(1)
                    }
                }

                if (localUpdated >= 0 && remoteUpdated < localUpdated) continue

                if (r.optBoolean("isDeleted", false)) {
                    if (localUpdated >= 0) {
                        val delMsg = ContentValues().apply {
                            put("is_deleted", 1)
                            put("sync_status", 1)
                            put("updated_at", remoteUpdated)
                        }
                        db.update("messages", delMsg, "id = ?", arrayOf(id))
                        if (localIsDeleted == 0) messagesMerged++
                    }
                    continue
                }

                val sessionId = r.getString("sessionId")
                val parentExists = queryCountArgs(
                    db, "SELECT COUNT(*) FROM sessions WHERE id = ? AND is_deleted = 0", arrayOf(sessionId)
                ) > 0
                if (!parentExists) continue

                val values = ContentValues().apply {
                    put("id", id)
                    put("session_id", sessionId)
                    put("role", r.optString("role", "user"))
                    put("content", r.optString("content", ""))
                    put("reasoning", r.optString("reasoning", ""))
                    put("status", r.optString("status", "done"))
                    put("is_deleted", 0)
                    put("sync_status", 1)
                    put("created_at", r.optLong("createdAt", remoteUpdated))
                    put("updated_at", remoteUpdated)
                }
                db.insertWithOnConflict("messages", null, values, SQLiteDatabase.CONFLICT_REPLACE)
                messagesMerged++
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }

        JSONObject().apply {
            put("providersMerged", providersMerged)
            put("sessionsMerged", sessionsMerged)
            put("messagesMerged", messagesMerged)
        }.toString()
    }

    private fun normalizeDefaultProvider(db: SQLiteDatabase) {
        val activeCount = queryCount(db, "SELECT COUNT(*) FROM providers WHERE is_deleted = 0")
        if (activeCount == 0) return
        val defaultCount = queryCount(db, "SELECT COUNT(*) FROM providers WHERE is_deleted = 0 AND is_default = 1")
        if (defaultCount == 1) return

        val keepId = db.rawQuery(
            if (defaultCount > 1) {
                "SELECT id FROM providers WHERE is_deleted = 0 AND is_default = 1 ORDER BY updated_at DESC LIMIT 1"
            } else {
                "SELECT id FROM providers WHERE is_deleted = 0 ORDER BY updated_at DESC LIMIT 1"
            },
            null
        ).use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: return

        val resetCv = ContentValues().apply { put("is_default", 0) }
        db.update("providers", resetCv, "is_deleted = 0 AND id != ?", arrayOf(keepId))

        val setCv = ContentValues().apply { put("is_default", 1) }
        db.update("providers", setCv, "id = ?", arrayOf(keepId))
    }

    private fun markTable(db: SQLiteDatabase, table: String, items: JSONArray?) {
        if (items == null) return
        val cv = ContentValues().apply { put("sync_status", 1) }
        for (i in 0 until items.length()) {
            val item = items.opt(i)
            if (item is JSONObject) {
                val id = item.optString("id", "")
                if (id.isBlank()) continue
                val updatedAt = item.optLong("updatedAt", 0L)
                db.update(table, cv, "id = ? AND updated_at <= ?", arrayOf(id, updatedAt.toString()))
            } else {
                val id = items.optString(i, "")
                if (id.isBlank()) continue
                db.update(table, cv, "id = ?", arrayOf(id))
            }
        }
    }

    private fun queryCountArgs(db: SQLiteDatabase, sql: String, args: Array<String>): Int {
        return db.rawQuery(sql, args).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }
    }

    private fun hasDefaultProvider(db: SQLiteDatabase, excludeId: String): Boolean {
        return db.rawQuery(
            "SELECT COUNT(*) FROM providers WHERE is_default = 1 AND is_deleted = 0 AND id != ?",
            arrayOf(excludeId)
        ).use { c -> c.moveToFirst() && c.getInt(0) > 0 }
    }

    private fun queryCount(db: SQLiteDatabase, sql: String): Int {
        return db.rawQuery(sql, null).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }
    }
}
