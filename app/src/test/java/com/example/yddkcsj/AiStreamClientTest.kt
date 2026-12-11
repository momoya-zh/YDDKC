package com.example.yddkcsj

import com.example.yddkcsj.network.AiStreamClient
import org.junit.Assert.assertEquals
import org.junit.Test

class AiStreamClientTest {

    @Test
    fun normalizeChatUrl_handlesTrailingSlashAndExistingPath() {
        assertEquals(
            "https://api.openai.com/v1/chat/completions",
            AiStreamClient.normalizeChatUrl("https://api.openai.com/v1")
        )
        assertEquals(
            "https://api.openai.com/v1/chat/completions",
            AiStreamClient.normalizeChatUrl("https://api.openai.com/v1/")
        )
        assertEquals(
            "https://api.deepseek.com/v1/chat/completions",
            AiStreamClient.normalizeChatUrl("https://api.deepseek.com/v1/chat/completions")
        )
    }

    @Test
    fun normalizeModelsUrl_handlesBaseAndFullChatUrls() {
        assertEquals(
            "http://192.168.1.10:11434/v1/models",
            AiStreamClient.normalizeModelsUrl("http://192.168.1.10:11434/v1/")
        )
        assertEquals(
            "https://api.openai.com/v1/models",
            AiStreamClient.normalizeModelsUrl("https://api.openai.com/v1/chat/completions")
        )
    }
}
