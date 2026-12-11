<script setup lang="ts">
import { ref, watch } from 'vue'
import { PRESET_SEED_COLORS, useChatStore } from '../stores/chatStore'
import { bridge } from '../services/bridge'
import { testBackendConnection } from '../services/syncService'
import type { ThemeMode } from '../types/chat'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
}>()

const store = useChatStore()
const activeTab = ref<'appearance' | 'storage'>('appearance')
const testingBackend = ref(false)
const authUsername = ref('')
const authPassword = ref('')

function formatTime(ts: number | null): string {
  return ts ? new Date(ts).toLocaleString() : '尚未同步'
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      store.refreshDbStats()
      void store.refreshCloudProfile()
    }
  }
)

async function handleExportJson() {
  const json = bridge.exportAllJson()
  const ok = await bridge.copyText(json)
  store.showToast(ok ? '已复制脱敏备份 JSON 到剪贴板' : '导出失败')
}

async function handleTestBackend() {
  testingBackend.value = true
  const res = await testBackendConnection(store.syncConfig)
  testingBackend.value = false
  store.showToast(res.message)
}

function handleTabChange(event: Event) {
  if (event.target !== event.currentTarget) return
  const val = (event.target as HTMLElement & { value?: string }).value
  if (val === 'appearance' || val === 'storage') {
    activeTab.value = val
  }
}

function handleThemeChange(event: Event) {
  const val = (event.target as HTMLElement & { value?: string }).value
  if (val === 'auto' || val === 'light' || val === 'dark') {
    store.setThemeMode(val as ThemeMode)
  }
}
</script>

<template>
  <mdui-dialog
    close-on-overlay-click
    :open="open"
    @closed="emit('update:open', false)"
  >
    <span slot="headline">外观与数据库</span>

    <div class="settings-body">
      <mdui-tabs
        full-width
        :value="activeTab"
        @change="handleTabChange"
      >
        <mdui-tab value="appearance">外观主题</mdui-tab>
        <mdui-tab value="storage">SQLite 与后台</mdui-tab>

        <mdui-tab-panel slot="panel" value="appearance">
          <div class="tab-panel-content">
          <div class="field-group">
            <div class="field-label">深色模式</div>
            <mdui-segmented-button-group
              selects="single"
              :value="store.themeMode"
              @change="handleThemeChange"
            >
              <mdui-segmented-button value="auto">跟随系统</mdui-segmented-button>
              <mdui-segmented-button value="light">浅色</mdui-segmented-button>
              <mdui-segmented-button value="dark">深色</mdui-segmented-button>
            </mdui-segmented-button-group>
          </div>

          <div class="field-group">
            <div class="field-label">Material You 动态配色</div>
            <div class="color-swatches">
              <button
                v-for="item in PRESET_SEED_COLORS"
                :key="item.hex"
                type="button"
                class="swatch-btn"
                :class="{ active: store.seedColor.toLowerCase() === item.hex.toLowerCase() }"
                :style="{ backgroundColor: item.hex }"
                :title="item.name"
                @click="store.setSeedColor(item.hex)"
              ></button>
              <input
                type="color"
                class="color-picker"
                :value="store.seedColor"
                @input="store.setSeedColor(($event.target as HTMLInputElement).value)"
              />
            </div>
          </div>
          </div>
        </mdui-tab-panel>

        <mdui-tab-panel slot="panel" value="storage">
          <div class="tab-panel-content">
          <mdui-card variant="outlined" class="stats-card">
            <div class="stats-row">
              <span>存储引擎</span>
              <strong>{{ store.dbStats.engine }}</strong>
            </div>
            <div class="stats-row">
              <span>数据库路径</span>
              <span class="mono-path">{{ store.dbStats.dbPath }}</span>
            </div>
            <div class="stats-row">
              <span>接口配置 / 会话 / 消息</span>
              <strong>
                {{ store.dbStats.providerCount }} / {{ store.dbStats.sessionCount }} / {{ store.dbStats.messageCount }}
              </strong>
            </div>
            <div class="stats-row">
              <span>待同步记录 (sync_status = 0)</span>
              <strong>{{ store.dbStats.pendingSyncCount }}</strong>
            </div>
          </mdui-card>

          <div class="storage-actions">
            <mdui-button variant="tonal" @click="store.refreshDbStats()">刷新统计</mdui-button>
            <mdui-button variant="outlined" @click="handleExportJson">复制 JSON 备份</mdui-button>
          </div>

          <mdui-divider></mdui-divider>

          <div class="field-group">
            <div class="field-label">二期云后台地址 (预留接口)</div>
            <mdui-text-field
              label="Backend URL"
              placeholder="http://192.168.1.100:8000"
              :value="store.syncConfig.backendUrl"
              @input="store.setSyncBackendUrl(($event.target as HTMLInputElement).value)"
            ></mdui-text-field>
            <mdui-button
              variant="tonal"
              :loading="testingBackend"
              @click="handleTestBackend"
            >
              测试 /health 连通性
            </mdui-button>
          </div>

          <mdui-divider></mdui-divider>

          <div v-if="!store.syncConfig.token" class="field-group">
            <div class="field-label">云端账号</div>
            <mdui-text-field
              label="用户名"
              :value="authUsername"
              @input="authUsername = ($event.target as HTMLInputElement).value"
            ></mdui-text-field>
            <mdui-text-field
              label="密码"
              type="password"
              toggle-password
              :value="authPassword"
              @input="authPassword = ($event.target as HTMLInputElement).value"
            ></mdui-text-field>
            <div class="storage-actions">
              <mdui-button
                variant="filled"
                :loading="store.isAuthLoading"
                @click="store.login(authUsername, authPassword)"
              >
                登录
              </mdui-button>
              <mdui-button
                variant="outlined"
                :disabled="store.isAuthLoading"
                @click="store.register(authUsername, authPassword)"
              >
                注册
              </mdui-button>
            </div>
          </div>

          <div v-else class="field-group">
            <mdui-card variant="outlined" class="stats-card">
              <div class="stats-row">
                <span>当前账号</span>
                <strong>{{ store.syncConfig.username }}</strong>
              </div>
              <div class="stats-row">
                <span>云端配置 / 会话 / 消息</span>
                <strong v-if="store.cloudStats">
                  {{ store.cloudStats.providerCount }} / {{ store.cloudStats.sessionCount }} / {{ store.cloudStats.messageCount }}
                </strong>
                <strong v-else>--</strong>
              </div>
              <div class="stats-row">
                <span>上次同步</span>
                <span>{{ formatTime(store.syncConfig.lastSyncAt) }}</span>
              </div>
              <div class="privacy-note">API Key 仅保存在本机，不会上传到云端</div>
            </mdui-card>
            <mdui-button
              variant="filled"
              :loading="store.isSyncing"
              @click="store.syncNow()"
            >
              立即双向同步
            </mdui-button>
            <mdui-button variant="text" @click="store.logout()">退出登录</mdui-button>
          </div>
          </div>
        </mdui-tab-panel>
      </mdui-tabs>
    </div>

    <mdui-button slot="action" variant="filled" @click="emit('update:open', false)">
      完成
    </mdui-button>
  </mdui-dialog>
</template>

<style scoped>
.settings-body {
  width: 100%;
  min-width: 0;
  overflow-x: hidden;
}

.settings-body mdui-tabs,
.settings-body mdui-segmented-button-group,
.settings-body mdui-text-field,
.settings-body .stats-card {
  width: 100%;
  min-width: 0;
}

.tab-panel-content {
  padding-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field-label {
  font-size: 13px;
  font-weight: 500;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.color-swatches {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.swatch-btn {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
}

.swatch-btn.active {
  border-color: rgb(var(--mdui-color-on-surface));
  transform: scale(1.08);
}

.color-picker {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
}

.stats-card {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
}

.stats-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: flex-start;
}

.mono-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  word-break: break-all;
  text-align: right;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.privacy-note {
  font-size: 12px;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.storage-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
