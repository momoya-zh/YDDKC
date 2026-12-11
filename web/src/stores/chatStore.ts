import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { setTheme } from 'mdui/functions/setTheme.js'
import { setColorScheme } from 'mdui/functions/setColorScheme.js'
import {
  fetchCurrentUser,
  loginAccount,
  registerAccount,
  syncWithBackend,
} from '../services/syncService'
import { bridge } from '../services/bridge'
import type {
  ChatMessage,
  ChatSession,
  CloudStats,
  DbStats,
  NativeEvent,
  ProviderConfig,
  SyncConfig,
  ThemeMode,
} from '../types/chat'

export const PRESET_SEED_COLORS = [
  { name: '经典紫', hex: '#6750A4' },
  { name: '海湾蓝', hex: '#0B57D0' },
  { name: '森野绿', hex: '#146C2E' },
  { name: '丹霞红', hex: '#B3261E' },
  { name: '青瓷色', hex: '#006874' },
]

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

export const useChatStore = defineStore('chat', () => {
  const providers = ref<ProviderConfig[]>([])
  const sessions = ref<ChatSession[]>([])
  const currentSessionId = ref<string>('')
  const messages = ref<ChatMessage[]>([])

  const isStreaming = ref(false)
  const activeRequestId = ref('')
  const streamingMessageId = ref('')

  const themeMode = ref<ThemeMode>('auto')
  const seedColor = ref('#6750A4')
  const snackbarMessage = ref('')
  const dbStats = ref<DbStats>(bridge.getDbStats())
  const syncConfig = ref<SyncConfig>({
    backendUrl: '',
    enabled: false,
    lastSyncAt: null,
    syncCursor: 0,
    token: '',
    username: '',
  })
  let syncOwner = ''
  const cloudStats = ref<CloudStats | null>(null)
  const isSyncing = ref(false)
  const isAuthLoading = ref(false)

  const fetchedModels = ref<string[]>([])
  const isFetchingModels = ref(false)
  let modelsRequestId = ''

  const currentSession = computed(
    () => sessions.value.find((s) => s.id === currentSessionId.value) ?? null
  )

  const activeProvider = computed(() => {
    const sid = currentSession.value?.providerId
    if (sid) {
      const found = providers.value.find((p) => p.id === sid)
      if (found) return found
    }
    return providers.value.find((p) => p.isDefault) ?? providers.value[0] ?? null
  })

  function showToast(msg: string) {
    snackbarMessage.value = msg
    setTimeout(() => {
      if (snackbarMessage.value === msg) {
        snackbarMessage.value = ''
      }
    }, 2600)
  }

  function applyThemeAndSystemBar() {
    setTheme(themeMode.value)
    setColorScheme(seedColor.value)
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches
    const isDark =
      themeMode.value === 'dark' || (themeMode.value === 'auto' && prefersDark)
    bridge.setSystemBarAppearance(isDark, isDark ? '#141218' : '#FEF7FF')
  }

  function setThemeMode(mode: ThemeMode) {
    themeMode.value = mode
    bridge.saveSetting('themeMode', mode)
    applyThemeAndSystemBar()
  }

  function setSeedColor(hex: string) {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return
    seedColor.value = hex
    bridge.saveSetting('seedColor', hex)
    applyThemeAndSystemBar()
  }

  function resetSyncCursor() {
    syncConfig.value.syncCursor = 0
    syncConfig.value.lastSyncAt = null
    bridge.saveSetting('syncCursor', '0')
    bridge.saveSetting('lastSyncAt', '')
  }

  function setSyncBackendUrl(url: string) {
    const prevNorm = syncConfig.value.backendUrl.trim().replace(/\/+$/, '')
    const nextNorm = url.trim().replace(/\/+$/, '')
    syncConfig.value.backendUrl = url
    bridge.saveSetting('backendUrl', url)
    if (prevNorm !== nextNorm) {
      resetSyncCursor()
      if (syncConfig.value.token) {
        persistAuth('', '')
        cloudStats.value = null
      }
      syncOwner = ''
      bridge.saveSetting('syncOwner', '')
    }
  }

  function refreshDbStats() {
    dbStats.value = bridge.getDbStats()
  }

  function persistAuth(token: string, username: string) {
    syncConfig.value.token = token
    syncConfig.value.username = username
    bridge.saveSetting('authToken', token)
    bridge.saveSetting('authUsername', username)
  }

  async function authenticate(mode: 'login' | 'register', username: string, password: string) {
    const url = syncConfig.value.backendUrl.trim()
    if (!url) {
      showToast('请先填写后端服务地址')
      return
    }
    if (!username.trim() || !password) {
      showToast('请输入用户名和密码')
      return
    }
    isAuthLoading.value = true
    try {
      const fn = mode === 'login' ? loginAccount : registerAccount
      const res = await fn(url, username.trim(), password)
      const nextOwner = `${res.user.username}@${url.replace(/\/+$/, '')}`
      if (syncOwner && syncOwner !== nextOwner) {
        resetSyncCursor()
      }
      syncOwner = nextOwner
      bridge.saveSetting('syncOwner', nextOwner)
      persistAuth(res.token, res.user.username)
      showToast(mode === 'login' ? '登录成功' : '注册成功，已自动登录')
      await refreshCloudProfile()
    } catch (err) {
      showToast(err instanceof Error ? err.message : '请求失败')
    } finally {
      isAuthLoading.value = false
    }
  }

  const login = (u: string, p: string) => authenticate('login', u, p)
  const register = (u: string, p: string) => authenticate('register', u, p)

  function logout() {
    persistAuth('', '')
    resetSyncCursor()
    syncOwner = ''
    bridge.saveSetting('syncOwner', '')
    cloudStats.value = null
    showToast('已退出登录')
  }

  async function refreshCloudProfile() {
    const { backendUrl, token } = syncConfig.value
    if (!backendUrl.trim() || !token) return
    try {
      const res = await fetchCurrentUser(backendUrl, token)
      cloudStats.value = res.stats
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (/token/i.test(msg)) {
        persistAuth('', '')
        showToast('登录已过期，请重新登录')
      }
      cloudStats.value = null
    }
  }

  async function syncNow() {
    const { backendUrl, token, syncCursor } = syncConfig.value
    if (!backendUrl.trim() || !token) {
      showToast('请先登录')
      return
    }
    if (isSyncing.value) return
    isSyncing.value = true
    try {
      const out = await syncWithBackend(backendUrl, token, syncCursor)
      syncConfig.value.syncCursor = out.nextCursor
      bridge.saveSetting('syncCursor', String(out.nextCursor))
      const now = Date.now()
      syncConfig.value.lastSyncAt = now
      bridge.saveSetting('lastSyncAt', String(now))
      if (!syncOwner && syncConfig.value.username) {
        syncOwner = `${syncConfig.value.username}@${backendUrl.trim().replace(/\/+$/, '')}`
        bridge.saveSetting('syncOwner', syncOwner)
      }

      providers.value = bridge.getProviders()
      sessions.value = bridge.getSessions()
      if (currentSessionId.value && !isStreaming.value) {
        if (sessions.value.some((s) => s.id === currentSessionId.value)) {
          messages.value = bridge.getMessages(currentSessionId.value)
        } else {
          currentSessionId.value = ''
          messages.value = []
        }
      }
      refreshDbStats()
      await refreshCloudProfile()
      showToast(`同步完成：上传 ${out.pushed} 条，合并 ${out.pulled} 条`)
    } catch (err) {
      showToast(`同步失败：${err instanceof Error ? err.message : '未知错误'}`)
    } finally {
      isSyncing.value = false
    }
  }

  function init() {
    bridge.recoverInterruptedStreams()
    const settings = bridge.getSettings()
    if (settings.themeMode === 'light' || settings.themeMode === 'dark' || settings.themeMode === 'auto') {
      themeMode.value = settings.themeMode
    }
    if (settings.seedColor && /^#[0-9a-fA-F]{6}$/.test(settings.seedColor)) {
      seedColor.value = settings.seedColor
    }
    if (settings.backendUrl) {
      syncConfig.value.backendUrl = settings.backendUrl
    }
    syncConfig.value.token = settings.authToken || ''
    syncConfig.value.username = settings.authUsername || ''
    syncConfig.value.lastSyncAt = settings.lastSyncAt ? Number(settings.lastSyncAt) : null
    syncConfig.value.syncCursor = settings.syncCursor ? Number(settings.syncCursor) || 0 : 0
    syncOwner = settings.syncOwner || ''

    applyThemeAndSystemBar()
    if (typeof window !== 'undefined' && window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (themeMode.value === 'auto') {
          applyThemeAndSystemBar()
        }
      })
    }

    providers.value = bridge.getProviders()
    sessions.value = bridge.getSessions()

    if (sessions.value.length > 0) {
      selectSession(sessions.value[0].id)
    }

    bridge.subscribeEvents(handleNativeEvent)
    refreshDbStats()
  }

  function selectSession(sessionId: string) {
    if (isStreaming.value) {
      abortCurrentStream()
    }
    currentSessionId.value = sessionId
    messages.value = bridge.getMessages(sessionId)
  }

  function createNewSession(initialTitle = '新对话'): ChatSession {
    if (isStreaming.value) {
      abortCurrentStream()
    }
    const p = activeProvider.value
    const created = bridge.createSession({
      title: initialTitle,
      providerId: p?.id ?? '',
      model: p?.model ?? '',
      systemPrompt: p?.systemPrompt ?? '',
    })
    sessions.value = bridge.getSessions()
    currentSessionId.value = created.id
    messages.value = []
    refreshDbStats()
    return created
  }

  function renameSession(sessionId: string, title: string) {
    const trimmed = title.trim()
    if (!trimmed) return
    bridge.updateSession({ id: sessionId, title: trimmed })
    sessions.value = bridge.getSessions()
  }

  function deleteSession(sessionId: string) {
    if (currentSessionId.value === sessionId && isStreaming.value) {
      abortCurrentStream()
    }
    bridge.deleteSession(sessionId)
    sessions.value = bridge.getSessions()
    if (currentSessionId.value === sessionId) {
      if (sessions.value.length > 0) {
        selectSession(sessions.value[0].id)
      } else {
        currentSessionId.value = ''
        messages.value = []
      }
    }
    refreshDbStats()
  }

  function saveProvider(data: Partial<ProviderConfig>): ProviderConfig {
    const saved = bridge.saveProvider(data)
    providers.value = bridge.getProviders()
    refreshDbStats()
    return saved
  }

  function deleteProvider(id: string) {
    bridge.deleteProvider(id)
    providers.value = bridge.getProviders()
    refreshDbStats()
  }

  function fetchProviderModels(baseUrl: string, apiKey: string) {
    if (!baseUrl.trim()) {
      showToast('请先填写 Base URL')
      return
    }
    isFetchingModels.value = true
    fetchedModels.value = []
    modelsRequestId = makeId()
    bridge.fetchModels(modelsRequestId, baseUrl, apiKey)
  }

  function sendUserMessage(rawText: string) {
    const text = rawText.trim()
    if (!text || isStreaming.value) return

    const provider = activeProvider.value
    if (!provider || !provider.baseUrl.trim() || !provider.model.trim()) {
      showToast('请先在 API 配置中填写 Base URL 和模型名称')
      return
    }

    let session = currentSession.value
    if (!session) {
      session = createNewSession(text.slice(0, 18))
    } else if (messages.value.length === 0 && session.title === '新对话') {
      renameSession(session.id, text.slice(0, 18))
    }

    const userMsg = bridge.addMessage({
      sessionId: session.id,
      role: 'user',
      content: text,
      reasoning: '',
      status: 'done',
    })
    messages.value.push(userMsg)

    const assistantMsg = bridge.addMessage({
      sessionId: session.id,
      role: 'assistant',
      content: '',
      reasoning: '',
      status: 'streaming',
    })
    messages.value.push(assistantMsg)

    const requestId = makeId()
    isStreaming.value = true
    activeRequestId.value = requestId
    streamingMessageId.value = assistantMsg.id

    const contextLimit = Math.max(2, provider.maxContext || 20)
    const history = messages.value
      .filter((m) => m.id !== assistantMsg.id && m.status !== 'error')
      .slice(-contextLimit)
      .map((m) => ({ role: m.role, content: m.content }))

    const sysPrompt = (session.systemPrompt || provider.systemPrompt || '').trim()
    const payloadMessages = sysPrompt
      ? [{ role: 'system', content: sysPrompt }, ...history]
      : history

    bridge.startChatStream(requestId, {
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      model: session.model || provider.model,
      messages: payloadMessages,
      temperature: provider.temperature ?? 0.7,
      stream: true,
    })

    sessions.value = bridge.getSessions()
    refreshDbStats()
  }

  function regenerateMessage(assistantMessageId: string) {
    if (isStreaming.value) return
    const idx = messages.value.findIndex((m) => m.id === assistantMessageId)
    if (idx <= 0) return
    const prevUser = [...messages.value.slice(0, idx)].reverse().find((m) => m.role === 'user')
    if (!prevUser) return

    bridge.deleteMessage(assistantMessageId)
    messages.value = messages.value.filter((m) => m.id !== assistantMessageId)

    const provider = activeProvider.value
    const session = currentSession.value
    if (!provider || !session) return

    const assistantMsg = bridge.addMessage({
      sessionId: session.id,
      role: 'assistant',
      content: '',
      reasoning: '',
      status: 'streaming',
    })
    messages.value.push(assistantMsg)

    const requestId = makeId()
    isStreaming.value = true
    activeRequestId.value = requestId
    streamingMessageId.value = assistantMsg.id

    const contextLimit = Math.max(2, provider.maxContext || 20)
    const history = messages.value
      .filter((m) => m.id !== assistantMsg.id && m.status !== 'error')
      .slice(-contextLimit)
      .map((m) => ({ role: m.role, content: m.content }))

    const sysPrompt = (session.systemPrompt || provider.systemPrompt || '').trim()
    const payloadMessages = sysPrompt
      ? [{ role: 'system', content: sysPrompt }, ...history]
      : history

    bridge.startChatStream(requestId, {
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      model: session.model || provider.model,
      messages: payloadMessages,
      temperature: provider.temperature ?? 0.7,
      stream: true,
    })
  }

  function deleteMessage(id: string) {
    bridge.deleteMessage(id)
    messages.value = messages.value.filter((m) => m.id !== id)
    sessions.value = bridge.getSessions()
    refreshDbStats()
  }

  function abortCurrentStream() {
    if (!isStreaming.value || !activeRequestId.value) return
    bridge.abortChatStream(activeRequestId.value)
  }

  function handleNativeEvent(event: NativeEvent) {
    if (event.type === 'models' && event.requestId === modelsRequestId) {
      isFetchingModels.value = false
      fetchedModels.value = event.models
      showToast(`已拉取 ${event.models.length} 个可用模型`)
      return
    }

    if (event.type === 'error' && event.requestId === modelsRequestId) {
      isFetchingModels.value = false
      showToast(`拉取模型失败: ${event.message}`)
      return
    }

    if (event.requestId !== activeRequestId.value) return

    const target = messages.value.find((m) => m.id === streamingMessageId.value)
    if (!target) return

    if (event.type === 'reasoning') {
      target.reasoning += event.content
      return
    }

    if (event.type === 'chunk') {
      target.content += event.content
      return
    }

    if (event.type === 'error') {
      target.status = 'error'
      if (!target.content) {
        target.content = `请求出错：${event.message}`
      }
      bridge.updateMessage({
        id: target.id,
        sessionId: target.sessionId,
        content: target.content,
        reasoning: target.reasoning,
        status: 'error',
      })
      isStreaming.value = false
      activeRequestId.value = ''
      streamingMessageId.value = ''
      refreshDbStats()
      showToast(event.message)
      return
    }

    if (event.type === 'done') {
      target.status = 'done'
      if (event.aborted && !target.content) {
        target.content = '（已停止生成）'
      }
      bridge.updateMessage({
        id: target.id,
        sessionId: target.sessionId,
        content: target.content,
        reasoning: target.reasoning,
        status: 'done',
      })
      isStreaming.value = false
      activeRequestId.value = ''
      streamingMessageId.value = ''
      sessions.value = bridge.getSessions()
      refreshDbStats()
    }
  }

  return {
    providers,
    sessions,
    currentSessionId,
    currentSession,
    activeProvider,
    messages,
    isStreaming,
    themeMode,
    seedColor,
    snackbarMessage,
    dbStats,
    syncConfig,
    cloudStats,
    isSyncing,
    isAuthLoading,
    login,
    register,
    logout,
    refreshCloudProfile,
    syncNow,
    fetchedModels,
    isFetchingModels,
    init,
    showToast,
    setThemeMode,
    setSeedColor,
    setSyncBackendUrl,
    refreshDbStats,
    selectSession,
    createNewSession,
    renameSession,
    deleteSession,
    saveProvider,
    deleteProvider,
    fetchProviderModels,
    sendUserMessage,
    regenerateMessage,
    deleteMessage,
    abortCurrentStream,
  }
})
