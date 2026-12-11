<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { useChatStore } from '../stores/chatStore'
import type { ProviderConfig } from '../types/chat'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
}>()

const store = useChatStore()
const showKey = ref(false)

const form = reactive({
  id: '',
  name: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  systemPrompt: '',
  temperature: 0.7,
  maxContext: 20,
  isDefault: true,
})

const PRESETS = [
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
  { name: 'Ollama', baseUrl: 'http://192.168.1.100:11434/v1', model: 'qwen2.5:7b' },
]

function loadProvider(p: ProviderConfig | null) {
  if (!p) {
    form.id = ''
    form.name = 'DeepSeek'
    form.baseUrl = 'https://api.deepseek.com/v1'
    form.apiKey = ''
    form.model = 'deepseek-chat'
    form.systemPrompt = ''
    form.temperature = 0.7
    form.maxContext = 20
    form.isDefault = true
    return
  }
  form.id = p.id
  form.name = p.name
  form.baseUrl = p.baseUrl
  form.apiKey = p.apiKey
  form.model = p.model
  form.systemPrompt = p.systemPrompt
  form.temperature = p.temperature
  form.maxContext = p.maxContext
  form.isDefault = p.isDefault
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      loadProvider(store.activeProvider)
    }
  }
)

function applyPreset(preset: { name: string; baseUrl: string; model: string }) {
  form.id = ''
  form.name = preset.name
  form.baseUrl = preset.baseUrl
  form.model = preset.model
}

function handleSave() {
  if (!form.baseUrl.trim() || !form.model.trim()) {
    store.showToast('Base URL 和模型名称不能为空')
    return
  }
  store.saveProvider({
    id: form.id || undefined,
    name: form.name.trim() || '自定义接口',
    baseUrl: form.baseUrl.trim(),
    apiKey: form.apiKey.trim(),
    model: form.model.trim(),
    systemPrompt: form.systemPrompt.trim(),
    temperature: Number(form.temperature) || 0.7,
    maxContext: Number(form.maxContext) || 20,
    isDefault: form.isDefault,
  })
  store.showToast('API 配置已保存到本地 SQLite')
  emit('update:open', false)
}

function handleDeleteCurrent() {
  if (!form.id) return
  store.deleteProvider(form.id)
  loadProvider(store.activeProvider)
  store.showToast('已删除该配置')
}
</script>

<template>
  <mdui-dialog
    close-on-overlay-click
    :open="open"
    @closed="emit('update:open', false)"
  >
    <span slot="headline">API 与模型配置 (BYOK)</span>

    <div class="dialog-body">
      <div v-if="store.providers.length > 0" class="saved-chips">
        <mdui-chip
          v-for="p in store.providers"
          :key="p.id"
          selectable
          :selected="p.id === form.id"
          @click="loadProvider(p)"
        >
          {{ p.name }}{{ p.isDefault ? ' (默认)' : '' }}
        </mdui-chip>
        <mdui-chip @click="loadProvider(null)">+ 新建</mdui-chip>
      </div>

      <div class="preset-row">
        <span class="section-label">常用预设：</span>
        <mdui-chip
          v-for="preset in PRESETS"
          :key="preset.name"
          @click="applyPreset(preset)"
        >
          {{ preset.name }}
        </mdui-chip>
      </div>

      <mdui-text-field
        label="配置名称"
        :value="form.name"
        @input="form.name = ($event.target as HTMLInputElement).value"
      ></mdui-text-field>

      <mdui-text-field
        label="Base URL (OpenAI 兼容)"
        placeholder="https://api.openai.com/v1"
        :value="form.baseUrl"
        @input="form.baseUrl = ($event.target as HTMLInputElement).value"
      ></mdui-text-field>

      <mdui-text-field
        label="API Key"
        :type="showKey ? 'text' : 'password'"
        placeholder="sk-..."
        :value="form.apiKey"
        @input="form.apiKey = ($event.target as HTMLInputElement).value"
      >
        <mdui-button-icon
          slot="end-icon"
          @click="showKey = !showKey"
        >
          <mdui-icon-visibility-off v-if="showKey"></mdui-icon-visibility-off>
          <mdui-icon-visibility v-else></mdui-icon-visibility>
        </mdui-button-icon>
      </mdui-text-field>

      <div class="model-row">
        <mdui-text-field
          class="model-input"
          label="模型名称"
          placeholder="gpt-4o-mini / deepseek-chat"
          :value="form.model"
          @input="form.model = ($event.target as HTMLInputElement).value"
        ></mdui-text-field>
        <mdui-button
          class="fetch-btn"
          variant="tonal"
          :loading="store.isFetchingModels"
          @click="store.fetchProviderModels(form.baseUrl, form.apiKey)"
        >
          拉取模型
        </mdui-button>
      </div>

      <div v-if="store.fetchedModels.length > 0" class="fetched-models">
        <mdui-chip
          v-for="m in store.fetchedModels.slice(0, 24)"
          :key="m"
          @click="form.model = m"
        >
          {{ m }}
        </mdui-chip>
      </div>

      <mdui-text-field
        label="System Prompt (可选)"
        rows="2"
        :value="form.systemPrompt"
        @input="form.systemPrompt = ($event.target as HTMLInputElement).value"
      ></mdui-text-field>

      <div class="slider-row">
        <span class="section-label">Temperature: {{ form.temperature }}</span>
        <mdui-slider
          min="0"
          max="2"
          step="0.1"
          :value="form.temperature"
          @change="form.temperature = Number(($event.target as HTMLInputElement).value)"
        ></mdui-slider>
      </div>
    </div>

    <mdui-button
      v-if="form.id"
      slot="action"
      variant="text"
      @click="handleDeleteCurrent"
    >
      删除
    </mdui-button>
    <mdui-button slot="action" variant="text" @click="emit('update:open', false)">
      取消
    </mdui-button>
    <mdui-button slot="action" variant="filled" @click="handleSave">
      保存并设为默认
    </mdui-button>
  </mdui-dialog>
</template>

<style scoped>
.dialog-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  min-width: 0;
  overflow-x: hidden;
  padding-top: 4px;
}

.dialog-body mdui-text-field,
.dialog-body mdui-slider {
  width: 100%;
  min-width: 0;
}

.saved-chips,
.preset-row,
.fetched-models {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  width: 100%;
  min-width: 0;
}

.fetched-models mdui-chip {
  max-width: 100%;
}

.section-label {
  font-size: 12.5px;
  color: rgb(var(--mdui-color-on-surface-variant));
}

.model-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  width: 100%;
  min-width: 0;
}

.model-input {
  flex: 1 1 160px;
  min-width: 0;
}

.fetch-btn {
  flex-shrink: 0;
}

.slider-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
</style>
