<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ChatSession } from '../types/chat'

const props = defineProps<{
  open: boolean
  sessions: ChatSession[]
  currentSessionId: string
}>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'select', id: string): void
  (e: 'create'): void
  (e: 'rename', id: string, title: string): void
  (e: 'delete', id: string): void
  (e: 'openProviders'): void
  (e: 'openSettings'): void
}>()

const searchQuery = ref('')

const filteredSessions = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return props.sessions
  return props.sessions.filter((s) => s.title.toLowerCase().includes(q))
})

function handleRename(session: ChatSession) {
  const nextTitle = window.prompt('重命名对话', session.title)
  if (nextTitle && nextTitle.trim()) {
    emit('rename', session.id, nextTitle.trim())
  }
}
</script>

<template>
  <mdui-navigation-drawer
    modal
    close-on-overlay-click
    :open="open"
    @closed="emit('update:open', false)"
  >
    <div class="drawer-inner">
      <div class="drawer-header">
        <div class="drawer-title">会话列表</div>
        <mdui-button variant="filled" full-width @click="emit('create')">
          <mdui-icon-add slot="icon"></mdui-icon-add>
          新建对话
        </mdui-button>
        <mdui-text-field
          class="drawer-search"
          placeholder="搜索历史对话"
          clearable
          :value="searchQuery"
          @input="searchQuery = ($event.target as HTMLInputElement).value"
        >
          <mdui-icon-search slot="icon"></mdui-icon-search>
        </mdui-text-field>
      </div>

      <div class="drawer-list-wrap">
        <mdui-list>
          <mdui-list-item
            v-for="session in filteredSessions"
            :key="session.id"
            rounded
            :active="session.id === currentSessionId"
            @click="emit('select', session.id)"
          >
            <mdui-icon-chat-bubble-outline slot="icon"></mdui-icon-chat-bubble-outline>
            <span class="session-title-text">{{ session.title }}</span>
            <span slot="description">{{ session.model || '默认模型' }}</span>
            <div slot="end-icon" class="session-item-actions" @click.stop>
              <mdui-button-icon title="重命名" @click="handleRename(session)">
                <mdui-icon-edit></mdui-icon-edit>
              </mdui-button-icon>
              <mdui-button-icon title="删除" @click="emit('delete', session.id)">
                <mdui-icon-delete-outline></mdui-icon-delete-outline>
              </mdui-button-icon>
            </div>
          </mdui-list-item>
        </mdui-list>
        <div v-if="filteredSessions.length === 0" class="drawer-empty">
          暂无匹配对话
        </div>
      </div>

      <mdui-divider></mdui-divider>
      <mdui-list class="drawer-footer">
        <mdui-list-item rounded @click="emit('openProviders')">
          <mdui-icon-key slot="icon"></mdui-icon-key>
          API 与模型配置
        </mdui-list-item>
        <mdui-list-item rounded @click="emit('openSettings')">
          <mdui-icon-tune slot="icon"></mdui-icon-tune>
          外观与数据库
        </mdui-list-item>
      </mdui-list>
    </div>
  </mdui-navigation-drawer>
</template>

<style scoped>
.drawer-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: rgb(var(--mdui-color-surface-container-low));
}

.drawer-header {
  padding: 16px 14px 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.drawer-title {
  font-size: 18px;
  font-weight: 600;
  color: rgb(var(--mdui-color-on-surface));
}

.drawer-list-wrap {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px;
}

.session-title-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-item-actions {
  display: flex;
  align-items: center;
}

.drawer-empty {
  text-align: center;
  padding: 28px 12px;
  font-size: 13px;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.drawer-footer {
  padding: 6px 8px 10px;
}
</style>
