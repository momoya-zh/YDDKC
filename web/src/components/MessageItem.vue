<script setup lang="ts">
import { computed } from 'vue'
import type { ChatMessage } from '../types/chat'
import { renderMarkdown } from '../utils/markdown'
import { bridge } from '../services/bridge'

const props = defineProps<{
  message: ChatMessage
}>()

const emit = defineEmits<{
  (e: 'copy', text: string): void
  (e: 'regenerate', id: string): void
  (e: 'delete', id: string): void
}>()

const isUser = computed(() => props.message.role === 'user')
const renderedHtml = computed(() => renderMarkdown(props.message.content))

function handleContentClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  const btn = target?.closest('.code-copy-btn') as HTMLElement | null
  if (!btn) return
  const encoded = btn.getAttribute('data-code')
  if (!encoded) return
  const code = decodeURIComponent(encoded)
  void bridge.copyText(code).then((ok) => {
    if (ok) {
      btn.textContent = '已复制'
      setTimeout(() => {
        btn.textContent = '复制'
      }, 1500)
    }
  })
}
</script>

<template>
  <div class="msg-row" :class="isUser ? 'msg-row-user' : 'msg-row-assistant'">
    <div class="msg-bubble" :class="[isUser ? 'bubble-user' : 'bubble-assistant', { 'bubble-error': message.status === 'error' }]">
      <div v-if="!isUser" class="msg-role-bar">
        <span class="msg-role-label">AI</span>
        <mdui-circular-progress
          v-if="message.status === 'streaming'"
          class="msg-spinner"
        ></mdui-circular-progress>
      </div>

      <details v-if="message.reasoning" class="reasoning-box">
        <summary>思考过程</summary>
        <div class="reasoning-text">{{ message.reasoning }}</div>
      </details>

      <div
        v-if="!isUser"
        class="markdown-body"
        v-html="renderedHtml"
        @click="handleContentClick"
      ></div>
      <div v-else class="user-text">{{ message.content }}</div>

      <div v-if="message.status !== 'streaming'" class="msg-actions">
        <mdui-button-icon
          title="复制"
          @click="emit('copy', message.content)"
        >
          <mdui-icon-content-copy></mdui-icon-content-copy>
        </mdui-button-icon>
        <mdui-button-icon
          v-if="!isUser"
          title="重新生成"
          @click="emit('regenerate', message.id)"
        >
          <mdui-icon-refresh></mdui-icon-refresh>
        </mdui-button-icon>
        <mdui-button-icon
          title="删除"
          @click="emit('delete', message.id)"
        >
          <mdui-icon-delete-outline></mdui-icon-delete-outline>
        </mdui-button-icon>
      </div>
    </div>
  </div>
</template>

<style scoped>
.msg-row {
  display: flex;
  width: 100%;
}

.msg-row-user {
  justify-content: flex-end;
}

.msg-row-assistant {
  justify-content: flex-start;
}

.msg-bubble {
  max-width: 88%;
  border-radius: 18px;
  padding: 10px 14px 6px;
  position: relative;
}

.bubble-user {
  background-color: rgb(var(--mdui-color-primary-container));
  color: rgb(var(--mdui-color-on-primary-container));
  border-bottom-right-radius: 6px;
}

.bubble-assistant {
  background-color: rgb(var(--mdui-color-surface-container));
  color: rgb(var(--mdui-color-on-surface));
  border-bottom-left-radius: 6px;
  width: 100%;
  max-width: 94%;
}

.bubble-error {
  background-color: rgb(var(--mdui-color-error-container));
  color: rgb(var(--mdui-color-on-error-container));
}

.msg-role-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.msg-role-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: rgb(var(--mdui-color-primary));
}

.msg-spinner {
  width: 14px;
  height: 14px;
}

.user-text {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 14.5px;
  line-height: 1.55;
}

.reasoning-box {
  margin-bottom: 8px;
  padding: 6px 10px;
  border-radius: 10px;
  background-color: rgba(var(--mdui-color-surface-variant), 0.5);
  font-size: 12.5px;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.reasoning-box summary {
  cursor: pointer;
  font-weight: 500;
}

.reasoning-text {
  margin-top: 6px;
  white-space: pre-wrap;
  line-height: 1.5;
}

.msg-actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
  margin-top: 2px;
  opacity: 0.78;
}

.msg-actions mdui-button-icon {
  --mdui-comp-button-icon-size: 30px;
}
</style>
