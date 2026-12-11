<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import { useChatStore } from './stores/chatStore'
import { bridge } from './services/bridge'
import SessionDrawer from './components/SessionDrawer.vue'
import MessageItem from './components/MessageItem.vue'
import ProviderDialog from './components/ProviderDialog.vue'
import SettingsDialog from './components/SettingsDialog.vue'

const store = useChatStore()

const drawerOpen = ref(false)
const providerDialogOpen = ref(false)
const settingsDialogOpen = ref(false)
const inputText = ref('')
const scrollContainer = ref<HTMLElement | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

const QUICK_PROMPTS = [
  '用通俗易懂的语言解释什么是 SQLite 事务',
  '帮我写一个 Kotlin 协程并发请求示例',
  '对比 Material Design 3 和传统扁平化设计的区别',
]

function scrollToBottom() {
  void nextTick(() => {
    if (scrollContainer.value) {
      scrollContainer.value.scrollTop = scrollContainer.value.scrollHeight
    }
  })
}

watch(
  () => store.messages.length,
  () => scrollToBottom()
)

watch(
  () => store.messages[store.messages.length - 1]?.content,
  () => scrollToBottom()
)

function autoResizeTextarea() {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`
}

function handleSend() {
  if (store.isStreaming) {
    store.abortCurrentStream()
    return
  }
  const text = inputText.value.trim()
  if (!text) return
  inputText.value = ''
  void nextTick(() => autoResizeTextarea())
  store.sendUserMessage(text)
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    handleSend()
  }
}

async function handleCopyMessage(text: string) {
  const ok = await bridge.copyText(text)
  store.showToast(ok ? '已复制到剪贴板' : '复制失败')
}

onMounted(() => {
  store.init()
  window.__onAndroidBack = () => {
    if (providerDialogOpen.value) {
      providerDialogOpen.value = false
      return 'true'
    }
    if (settingsDialogOpen.value) {
      settingsDialogOpen.value = false
      return 'true'
    }
    if (drawerOpen.value) {
      drawerOpen.value = false
      return 'true'
    }
    return 'false'
  }
})
</script>

<template>
  <div class="app-shell">
    <mdui-layout full-height class="app-layout">
      <mdui-top-app-bar>
        <mdui-button-icon @click="drawerOpen = true">
          <mdui-icon-menu></mdui-icon-menu>
        </mdui-button-icon>
        <mdui-top-app-bar-title>
          <div class="topbar-title-wrap" @click="providerDialogOpen = true">
            <span class="topbar-main-title">{{ store.currentSession?.title || 'MD3 AI Chat' }}</span>
            <span class="topbar-sub-title">
              {{ store.activeProvider ? `${store.activeProvider.name} · ${store.activeProvider.model}` : '点击配置 Base URL 与 API Key' }}
            </span>
          </div>
        </mdui-top-app-bar-title>
        <mdui-button-icon title="API 配置" @click="providerDialogOpen = true">
          <mdui-icon-key></mdui-icon-key>
        </mdui-button-icon>
        <mdui-button-icon title="外观与数据库" @click="settingsDialogOpen = true">
          <mdui-icon-tune></mdui-icon-tune>
        </mdui-button-icon>
      </mdui-top-app-bar>

      <mdui-layout-main class="app-main">
        <div ref="scrollContainer" class="chat-scroll-area">
      <div v-if="store.messages.length === 0" class="empty-onboarding">
        <mdui-card variant="filled" class="onboarding-card">
          <div class="onboarding-title">欢迎使用 MD3 AI Chat</div>
          <div class="onboarding-desc">
            原生 Android SQLite 本地持久化 + 原生 SSE 流式传输，支持自定义 Base URL 与 API Key。
          </div>
          <div v-if="!store.activeProvider" class="onboarding-cta">
            <mdui-button variant="filled" @click="providerDialogOpen = true">
              <mdui-icon-key slot="icon"></mdui-icon-key>
              立即配置 API Key
            </mdui-button>
          </div>
        </mdui-card>

        <div class="quick-prompts">
          <mdui-chip
            v-for="prompt in QUICK_PROMPTS"
            :key="prompt"
            @click="store.sendUserMessage(prompt)"
          >
            {{ prompt }}
          </mdui-chip>
        </div>
      </div>

      <MessageItem
        v-for="msg in store.messages"
        :key="msg.id"
        :message="msg"
        @copy="handleCopyMessage"
        @regenerate="store.regenerateMessage"
        @delete="store.deleteMessage"
      />
    </div>

    <div class="composer-bar">
      <div class="composer-input-wrap">
        <textarea
          ref="textareaRef"
          v-model="inputText"
          class="composer-textarea"
          rows="1"
          placeholder="输入消息，Enter 发送..."
          @input="autoResizeTextarea"
          @keydown="handleKeydown"
        ></textarea>
      </div>
      <mdui-button-icon
        variant="filled"
        :disabled="!store.isStreaming && !inputText.trim()"
        @click="handleSend"
      >
        <mdui-icon-stop v-if="store.isStreaming"></mdui-icon-stop>
        <mdui-icon-send v-else></mdui-icon-send>
      </mdui-button-icon>
    </div>
      </mdui-layout-main>
    </mdui-layout>

    <SessionDrawer
      v-model:open="drawerOpen"
      :sessions="store.sessions"
      :current-session-id="store.currentSessionId"
      @select="(id) => { store.selectSession(id); drawerOpen = false }"
      @create="() => { store.createNewSession(); drawerOpen = false }"
      @rename="store.renameSession"
      @delete="store.deleteSession"
      @open-providers="() => { drawerOpen = false; providerDialogOpen = true }"
      @open-settings="() => { drawerOpen = false; settingsDialogOpen = true }"
    />

    <ProviderDialog v-model:open="providerDialogOpen" />
    <SettingsDialog v-model:open="settingsDialogOpen" />

    <div v-if="store.snackbarMessage" class="toast-banner">
      {{ store.snackbarMessage }}
    </div>
  </div>
</template>

<style scoped>
.topbar-title-wrap {
  display: flex;
  flex-direction: column;
  cursor: pointer;
  line-height: 1.2;
}

.topbar-main-title {
  font-size: 16px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.topbar-sub-title {
  font-size: 11.5px;
  color: rgb(var(--mdui-color-on-surface-variant));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-onboarding {
  margin: auto 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 12px 4px;
}

.onboarding-card {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.onboarding-title {
  font-size: 18px;
  font-weight: 600;
}

.onboarding-desc {
  font-size: 13.5px;
  line-height: 1.55;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.quick-prompts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.toast-banner {
  position: fixed;
  left: 50%;
  bottom: 74px;
  transform: translateX(-50%);
  background-color: rgb(var(--mdui-color-inverse-surface));
  color: rgb(var(--mdui-color-inverse-on-surface));
  padding: 8px 16px;
  border-radius: 20px;
  font-size: 13px;
  z-index: 3000;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
  pointer-events: none;
}
</style>
