import type {
  ChatMessage,
  ChatSession,
  DbStats,
  NativeEvent,
  PendingSyncPayload,
  ProviderConfig,
  PullSyncResponse,
  SyncMergeResult,
} from '../types/chat'

type EventListener = (event: NativeEvent) => void

const STORAGE_KEYS = {
  providers: 'yddkc_providers',
  sessions: 'yddkc_sessions',
  messages: 'yddkc_messages',
  settings: 'yddkc_settings',
}

const listeners = new Set<EventListener>()
const webAbortControllers = new Map<string, AbortController>()

function hasNativeBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.AndroidBridge)
}

if (typeof window !== 'undefined') {
  window.__onNativeEvent = (raw: string) => {
    try {
      const event = JSON.parse(raw) as NativeEvent
      listeners.forEach((cb) => cb(event))
    } catch {
      // Ignore malformed native events
    }
  }
}

function emitWebEvent(event: NativeEvent) {
  listeners.forEach((cb) => cb(event))
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeLocal<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value))
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

export const bridge = {
  isAndroid(): boolean {
    return hasNativeBridge()
  },

  subscribeEvents(cb: EventListener): () => void {
    listeners.add(cb)
    return () => listeners.delete(cb)
  },

  getProviders(): ProviderConfig[] {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getProviders()) as ProviderConfig[]
    }
    return readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, []).sort(
      (a, b) => Number(b.isDefault) - Number(a.isDefault) || b.updatedAt - a.updatedAt
    )
  },

  saveProvider(provider: Partial<ProviderConfig>): ProviderConfig {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.saveProvider(JSON.stringify(provider))) as ProviderConfig
    }
    const list = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
    const now = Date.now()
    const id = provider.id || makeId()
    let isDefault = Boolean(provider.isDefault)
    if (!list.some((p) => p.id !== id && p.isDefault) && !isDefault) {
      isDefault = true
    }
    if (isDefault) {
      list.forEach((p) => {
        if (p.id !== id) p.isDefault = false
      })
    }
    const existing = list.find((p) => p.id === id)
    const saved: ProviderConfig = {
      id,
      name: provider.name || 'Custom Provider',
      baseUrl: provider.baseUrl || '',
      apiKey: provider.apiKey || '',
      model: provider.model || '',
      systemPrompt: provider.systemPrompt || '',
      temperature: provider.temperature ?? 0.7,
      maxContext: provider.maxContext ?? 20,
      isDefault,
      syncStatus: 0,
      createdAt: existing?.createdAt || provider.createdAt || now,
      updatedAt: now,
    }
    const next = list.filter((p) => p.id !== id)
    next.unshift(saved)
    writeLocal(STORAGE_KEYS.providers, next)
    return saved
  },

  deleteProvider(id: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.deleteProvider(id)
    }
    const list = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
    const target = list.find((p) => p.id === id)
    const next = list.filter((p) => p.id !== id)
    if (target?.isDefault && next.length > 0) {
      next[0].isDefault = true
    }
    writeLocal(STORAGE_KEYS.providers, next)
    return true
  },

  getSessions(): ChatSession[] {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getSessions()) as ChatSession[]
    }
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    const messages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    return sessions
      .map((s) => ({
        ...s,
        messageCount: messages.filter((m) => m.sessionId === s.id).length,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  },

  createSession(session: Partial<ChatSession>): ChatSession {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.createSession(JSON.stringify(session))) as ChatSession
    }
    const list = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    const now = Date.now()
    const created: ChatSession = {
      id: session.id || makeId(),
      title: session.title || '新对话',
      providerId: session.providerId || '',
      model: session.model || '',
      systemPrompt: session.systemPrompt || '',
      syncStatus: 0,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    }
    list.unshift(created)
    writeLocal(STORAGE_KEYS.sessions, list)
    return created
  },

  updateSession(session: Partial<ChatSession> & { id: string }): ChatSession {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.updateSession(JSON.stringify(session))) as ChatSession
    }
    const list = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    const now = Date.now()
    const idx = list.findIndex((s) => s.id === session.id)
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...session, updatedAt: now }
      writeLocal(STORAGE_KEYS.sessions, list)
      return list[idx]
    }
    return { ...session, title: session.title || '新对话', providerId: '', model: '', systemPrompt: '', createdAt: now, updatedAt: now }
  },

  deleteSession(id: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.deleteSession(id)
    }
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, []).filter((s) => s.id !== id)
    const messages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, []).filter((m) => m.sessionId !== id)
    writeLocal(STORAGE_KEYS.sessions, sessions)
    writeLocal(STORAGE_KEYS.messages, messages)
    return true
  },

  getMessages(sessionId: string): ChatMessage[] {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getMessages(sessionId)) as ChatMessage[]
    }
    return readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
      .filter((m) => m.sessionId === sessionId)
      .sort((a, b) => a.createdAt - b.createdAt)
  },

  addMessage(msg: Partial<ChatMessage> & { sessionId: string; role: ChatMessage['role'] }): ChatMessage {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.addMessage(JSON.stringify(msg))) as ChatMessage
    }
    const list = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    const now = Date.now()
    const created: ChatMessage = {
      id: msg.id || makeId(),
      sessionId: msg.sessionId,
      role: msg.role,
      content: msg.content || '',
      reasoning: msg.reasoning || '',
      status: msg.status || 'done',
      syncStatus: 0,
      createdAt: msg.createdAt || now,
    }
    list.push(created)
    writeLocal(STORAGE_KEYS.messages, list)
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    const sIdx = sessions.findIndex((s) => s.id === msg.sessionId)
    if (sIdx >= 0) {
      sessions[sIdx].updatedAt = now
      writeLocal(STORAGE_KEYS.sessions, sessions)
    }
    return created
  },

  updateMessage(msg: Partial<ChatMessage> & { id: string; sessionId?: string }): void {
    if (hasNativeBridge()) {
      window.AndroidBridge!.updateMessage(JSON.stringify(msg))
      return
    }
    const list = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    const idx = list.findIndex((m) => m.id === msg.id)
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...msg }
      writeLocal(STORAGE_KEYS.messages, list)
    }
  },

  deleteMessage(id: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.deleteMessage(id)
    }
    const list = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, []).filter((m) => m.id !== id)
    writeLocal(STORAGE_KEYS.messages, list)
    return true
  },

  clearSessionMessages(sessionId: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.clearSessionMessages(sessionId)
    }
    const list = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, []).filter((m) => m.sessionId !== sessionId)
    writeLocal(STORAGE_KEYS.messages, list)
    return true
  },

  getSettings(): Record<string, string> {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getSettings()) as Record<string, string>
    }
    return readLocal<Record<string, string>>(STORAGE_KEYS.settings, {})
  },

  saveSetting(key: string, value: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.saveSetting(key, value)
    }
    const settings = readLocal<Record<string, string>>(STORAGE_KEYS.settings, {})
    settings[key] = value
    writeLocal(STORAGE_KEYS.settings, settings)
    return true
  },

  getDbStats(): DbStats {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getDbStats()) as DbStats
    }
    const providers = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    const messages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    return {
      engine: 'Web LocalStorage (Dev)',
      dbName: 'localStorage',
      dbPath: 'browser://localStorage',
      dbVersion: 1,
      providerCount: providers.length,
      sessionCount: sessions.length,
      messageCount: messages.length,
      pendingSyncCount: providers.length + sessions.length + messages.length,
    }
  },

  exportAllJson(): string {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.exportAllJson()
    }
    return JSON.stringify(
      {
        exportedAt: Date.now(),
        version: 1,
        providers: readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, []).map((p) => ({
          ...p,
          apiKey: p.apiKey ? '***' : '',
        })),
        sessions: readLocal<ChatSession[]>(STORAGE_KEYS.sessions, []),
        messages: readLocal<ChatMessage[]>(STORAGE_KEYS.messages, []),
        settings: readLocal<Record<string, string>>(STORAGE_KEYS.settings, {}),
      },
      null,
      2
    )
  },

  getPendingSync(): PendingSyncPayload {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getPendingSync()) as PendingSyncPayload
    }
    const providers = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
      .filter((p) => p.syncStatus !== 1)
      .map(({ apiKey: _apiKey, ...rest }) => ({ ...rest, isDeleted: false }))
    const allMessages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    const pendingMessages = allMessages.filter((m) => m.syncStatus !== 1 && m.status !== 'streaming')
    const pendingSessionIds = new Set(pendingMessages.map((m) => m.sessionId))
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
      .filter((s) => s.syncStatus !== 1 || pendingSessionIds.has(s.id))
      .map((s) => ({ ...s, isDeleted: false }))
    const messages = pendingMessages.map((m) => ({ ...m, isDeleted: false }))
    return { providers, sessions, messages }
  },

  markSynced(ids: { providerIds: string[]; sessionIds: string[]; messageIds: string[] }): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.markSynced(JSON.stringify(ids))
    }
    const mark = <T extends { id: string; syncStatus?: number }>(key: string, list: string[]) => {
      const items = readLocal<T[]>(key, [])
      items.forEach((it) => {
        if (list.includes(it.id)) it.syncStatus = 1
      })
      writeLocal(key, items)
    }
    mark(STORAGE_KEYS.providers, ids.providerIds)
    mark(STORAGE_KEYS.sessions, ids.sessionIds)
    mark(STORAGE_KEYS.messages, ids.messageIds)
    return true
  },

  applyRemoteSync(payload: PullSyncResponse): SyncMergeResult {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.applyRemoteSync(JSON.stringify(payload))) as SyncMergeResult
    }
    const result: SyncMergeResult = { providersMerged: 0, sessionsMerged: 0, messagesMerged: 0 }

    let providers = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
    for (const r of payload.providers as unknown as Array<ProviderConfig & { isDeleted?: boolean }>) {
      if (r.isDeleted) {
        providers = providers.filter((p) => p.id !== r.id)
        result.providersMerged++
        continue
      }
      const idx = providers.findIndex((p) => p.id === r.id)
      if (idx >= 0) {
        if (r.updatedAt < providers[idx].updatedAt) continue
        providers[idx] = { ...providers[idx], ...r, apiKey: providers[idx].apiKey, isDefault: providers[idx].isDefault, syncStatus: 1 }
      } else {
        providers.push({ ...r, apiKey: '', isDefault: providers.length === 0 && Boolean(r.isDefault), syncStatus: 1 })
      }
      result.providersMerged++
    }
    writeLocal(STORAGE_KEYS.providers, providers)

    let sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    for (const r of payload.sessions as unknown as Array<ChatSession & { isDeleted?: boolean }>) {
      if (r.isDeleted) {
        sessions = sessions.filter((s) => s.id !== r.id)
        result.sessionsMerged++
        continue
      }
      const idx = sessions.findIndex((s) => s.id === r.id)
      if (idx >= 0) {
        if (r.updatedAt < sessions[idx].updatedAt) continue
        sessions[idx] = { ...sessions[idx], ...r, syncStatus: 1 }
      } else {
        sessions.push({ ...r, syncStatus: 1 })
      }
      result.sessionsMerged++
    }
    writeLocal(STORAGE_KEYS.sessions, sessions)

    let messages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    for (const r of payload.messages as unknown as Array<ChatMessage & { isDeleted?: boolean }>) {
      if (r.isDeleted) {
        messages = messages.filter((m) => m.id !== r.id)
        result.messagesMerged++
        continue
      }
      if (!sessions.some((s) => s.id === r.sessionId)) continue
      const idx = messages.findIndex((m) => m.id === r.id)
      const merged = { ...r, syncStatus: 1 }
      if (idx >= 0) messages[idx] = merged
      else messages.push(merged)
      result.messagesMerged++
    }
    writeLocal(STORAGE_KEYS.messages, messages)
    return result
  },

  startChatStream(
    requestId: string,
    payload: {
      baseUrl: string
      apiKey: string
      model: string
      messages: Array<{ role: string; content: string }>
      temperature: number
      stream?: boolean
    }
  ) {
    if (hasNativeBridge()) {
      window.AndroidBridge!.startChatStream(requestId, JSON.stringify(payload))
      return
    }
    void startBrowserStream(requestId, payload)
  },

  abortChatStream(requestId: string) {
    if (hasNativeBridge()) {
      window.AndroidBridge!.abortChatStream(requestId)
      return
    }
    webAbortControllers.get(requestId)?.abort()
  },

  fetchModels(requestId: string, baseUrl: string, apiKey: string) {
    if (hasNativeBridge()) {
      window.AndroidBridge!.fetchModels(requestId, baseUrl, apiKey)
      return
    }
    void fetchBrowserModels(requestId, baseUrl, apiKey)
  },

  async copyText(text: string): Promise<boolean> {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.copyText(text)
    }
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  },

  setSystemBarAppearance(isDark: boolean, bgColorHex: string) {
    if (hasNativeBridge()) {
      window.AndroidBridge!.setSystemBarAppearance(isDark, bgColorHex)
    }
  },
}

async function startBrowserStream(
  requestId: string,
  payload: {
    baseUrl: string
    apiKey: string
    model: string
    messages: Array<{ role: string; content: string }>
    temperature: number
    stream?: boolean
  }
) {
  const controller = new AbortController()
  webAbortControllers.set(requestId, controller)
  try {
    const base = payload.baseUrl.trim().replace(/\/+$/, '')
    const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    }
    if (payload.apiKey.trim()) {
      headers.Authorization = `Bearer ${payload.apiKey.trim()}`
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: payload.model,
        messages: payload.messages,
        temperature: payload.temperature,
        stream: payload.stream ?? true,
      }),
    })

    if (!resp.ok) {
      const errText = await resp.text()
      emitWebEvent({ type: 'error', requestId, message: `HTTP ${resp.status}: ${errText.slice(0, 400)}` })
      return
    }

    const reader = resp.body?.getReader()
    if (!reader) {
      emitWebEvent({ type: 'error', requestId, message: '浏览器不支持流式读取' })
      return
    }

    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') continue
        try {
          const parsed = JSON.parse(data)
          const delta = parsed?.choices?.[0]?.delta || parsed?.choices?.[0]?.message
          if (delta?.reasoning_content || delta?.reasoning) {
            emitWebEvent({
              type: 'reasoning',
              requestId,
              content: delta.reasoning_content || delta.reasoning,
            })
          }
          if (delta?.content) {
            emitWebEvent({ type: 'chunk', requestId, content: delta.content })
          }
        } catch {
          // Ignore partial JSON lines
        }
      }
    }
    emitWebEvent({ type: 'done', requestId, aborted: false })
  } catch (err) {
    if (controller.signal.aborted) {
      emitWebEvent({ type: 'done', requestId, aborted: true })
    } else {
      emitWebEvent({
        type: 'error',
        requestId,
        message: err instanceof Error ? err.message : '请求失败',
      })
    }
  } finally {
    webAbortControllers.delete(requestId)
  }
}

async function fetchBrowserModels(requestId: string, baseUrl: string, apiKey: string) {
  try {
    let base = baseUrl.trim().replace(/\/+$/, '')
    if (base.endsWith('/chat/completions')) {
      base = base.slice(0, -'/chat/completions'.length).replace(/\/+$/, '')
    }
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`
    const resp = await fetch(`${base}/models`, { headers })
    if (!resp.ok) {
      const errText = await resp.text()
      emitWebEvent({ type: 'error', requestId, message: `HTTP ${resp.status}: ${errText.slice(0, 300)}` })
      return
    }
    const json = (await resp.json()) as { data?: Array<{ id?: string }> }
    const models = (json.data || [])
      .map((item) => item.id || '')
      .filter(Boolean)
      .sort()
    emitWebEvent({ type: 'models', requestId, models })
  } catch (err) {
    emitWebEvent({
      type: 'error',
      requestId,
      message: err instanceof Error ? err.message : '拉取模型失败',
    })
  }
}
