import type {
  ChatMessage,
  ChatSession,
  DbStats,
  NativeEvent,
  PendingSyncPayload,
  ProviderConfig,
  PullSyncResponse,
  SyncedItemRef,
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

  recoverInterruptedStreams(): void {
    if (hasNativeBridge()) return
    const now = Date.now()
    const list = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    let changed = false
    list.forEach((m) => {
      if (!m.isDeleted && m.status === 'streaming') {
        m.content = m.content || '（生成已中断）'
        m.status = 'done'
        m.syncStatus = 0
        m.updatedAt = now
        changed = true
      }
    })
    if (changed) writeLocal(STORAGE_KEYS.messages, list)
  },

  getProviders(): ProviderConfig[] {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getProviders()) as ProviderConfig[]
    }
    return readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
      .filter((p) => !p.isDeleted)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.updatedAt - a.updatedAt)
  },

  saveProvider(provider: Partial<ProviderConfig>): ProviderConfig {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.saveProvider(JSON.stringify(provider))) as ProviderConfig
    }
    const list = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
    const now = Date.now()
    const id = provider.id || makeId()
    let isDefault = Boolean(provider.isDefault)
    if (!list.some((p) => !p.isDeleted && p.id !== id && p.isDefault) && !isDefault) {
      isDefault = true
    }
    if (isDefault) {
      list.forEach((p) => {
        if (!p.isDeleted && p.id !== id && p.isDefault) {
          p.isDefault = false
          p.syncStatus = 0
          p.updatedAt = now
        }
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
      isDeleted: false,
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
    const now = Date.now()
    const list = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
    const target = list.find((p) => p.id === id && !p.isDeleted)
    if (!target) return false
    target.isDeleted = true
    target.isDefault = false
    target.syncStatus = 0
    target.updatedAt = now
    if (target.isDefault || !list.some((p) => !p.isDeleted && p.isDefault)) {
      const nextActive = list
        .filter((p) => !p.isDeleted)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0]
      if (nextActive) {
        nextActive.isDefault = true
        nextActive.syncStatus = 0
        nextActive.updatedAt = now
      }
    }
    writeLocal(STORAGE_KEYS.providers, list)
    return true
  },

  getSessions(): ChatSession[] {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getSessions()) as ChatSession[]
    }
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, []).filter((s) => !s.isDeleted)
    const messages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, []).filter((m) => !m.isDeleted)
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
      isDeleted: false,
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
      list[idx] = { ...list[idx], ...session, syncStatus: 0, updatedAt: now }
      writeLocal(STORAGE_KEYS.sessions, list)
      return list[idx]
    }
    return { ...session, title: session.title || '新对话', providerId: '', model: '', systemPrompt: '', createdAt: now, updatedAt: now }
  },

  deleteSession(id: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.deleteSession(id)
    }
    const now = Date.now()
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    let deleted = false
    sessions.forEach((s) => {
      if (s.id === id && !s.isDeleted) {
        s.isDeleted = true
        s.syncStatus = 0
        s.updatedAt = now
        deleted = true
      }
    })
    const messages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    messages.forEach((m) => {
      if (m.sessionId === id && !m.isDeleted) {
        m.isDeleted = true
        m.syncStatus = 0
        m.updatedAt = now
      }
    })
    writeLocal(STORAGE_KEYS.sessions, sessions)
    writeLocal(STORAGE_KEYS.messages, messages)
    return deleted
  },

  getMessages(sessionId: string): ChatMessage[] {
    if (hasNativeBridge()) {
      return JSON.parse(window.AndroidBridge!.getMessages(sessionId)) as ChatMessage[]
    }
    return readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
      .filter((m) => m.sessionId === sessionId && !m.isDeleted)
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
      isDeleted: false,
      syncStatus: 0,
      createdAt: msg.createdAt || now,
      updatedAt: msg.createdAt || now,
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
      list[idx] = { ...list[idx], ...msg, syncStatus: 0, updatedAt: Date.now() }
      writeLocal(STORAGE_KEYS.messages, list)
    }
  },

  deleteMessage(id: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.deleteMessage(id)
    }
    const now = Date.now()
    const list = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    let deleted = false
    list.forEach((m) => {
      if (m.id === id && !m.isDeleted) {
        m.isDeleted = true
        m.syncStatus = 0
        m.updatedAt = now
        deleted = true
      }
    })
    writeLocal(STORAGE_KEYS.messages, list)
    return deleted
  },

  clearSessionMessages(sessionId: string): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.clearSessionMessages(sessionId)
    }
    const now = Date.now()
    const list = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    list.forEach((m) => {
      if (m.sessionId === sessionId && !m.isDeleted) {
        m.isDeleted = true
        m.syncStatus = 0
        m.updatedAt = now
      }
    })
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
    const activeProviders = providers.filter((p) => !p.isDeleted)
    const activeSessions = sessions.filter((s) => !s.isDeleted)
    const activeMessages = messages.filter((m) => !m.isDeleted)
    const pendingCount =
      providers.filter((p) => p.syncStatus !== 1).length +
      sessions.filter((s) => s.syncStatus !== 1).length +
      messages.filter((m) => m.syncStatus !== 1 && m.status !== 'streaming').length
    return {
      engine: 'Web LocalStorage (Dev)',
      dbName: 'localStorage',
      dbPath: 'browser://localStorage',
      dbVersion: 2,
      providerCount: activeProviders.length,
      sessionCount: activeSessions.length,
      messageCount: activeMessages.length,
      pendingSyncCount: pendingCount,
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
        providers: readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
          .filter((p) => !p.isDeleted)
          .map((p) => ({
            ...p,
            apiKey: p.apiKey ? '***' : '',
          })),
        sessions: readLocal<ChatSession[]>(STORAGE_KEYS.sessions, []).filter((s) => !s.isDeleted),
        messages: readLocal<ChatMessage[]>(STORAGE_KEYS.messages, []).filter((m) => !m.isDeleted),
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
      .map(({ apiKey: _apiKey, ...rest }) => ({ ...rest, isDeleted: Boolean(rest.isDeleted) }))
    const allMessages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    const pendingMessages = allMessages.filter((m) => m.syncStatus !== 1 && m.status !== 'streaming')
    const pendingSessionIds = new Set(pendingMessages.map((m) => m.sessionId))
    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
      .filter((s) => s.syncStatus !== 1 || pendingSessionIds.has(s.id))
      .map((s) => ({ ...s, isDeleted: Boolean(s.isDeleted) }))
    const messages = pendingMessages.map((m) => ({
      ...m,
      isDeleted: Boolean(m.isDeleted),
      updatedAt: m.updatedAt ?? m.createdAt,
    }))
    return { providers, sessions, messages }
  },

  markSynced(ids: {
    providerIds: Array<string | SyncedItemRef>
    sessionIds: Array<string | SyncedItemRef>
    messageIds: Array<string | SyncedItemRef>
  }): boolean {
    if (hasNativeBridge()) {
      return window.AndroidBridge!.markSynced(JSON.stringify(ids))
    }
    const mark = <T extends { id: string; syncStatus?: number; updatedAt?: number; createdAt?: number }>(
      key: string,
      refs: Array<string | SyncedItemRef>
    ) => {
      const refMap = new Map<string, number | null>()
      refs.forEach((r) => {
        if (typeof r === 'string') refMap.set(r, null)
        else refMap.set(r.id, r.updatedAt)
      })
      const items = readLocal<T[]>(key, [])
      items.forEach((it) => {
        if (!refMap.has(it.id)) return
        const maxTs = refMap.get(it.id)
        const itemTs = it.updatedAt ?? it.createdAt ?? 0
        if (maxTs === null || maxTs === undefined || itemTs <= maxTs) {
          it.syncStatus = 1
        }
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

    const providers = readLocal<ProviderConfig[]>(STORAGE_KEYS.providers, [])
    for (const r of payload.providers as unknown as Array<ProviderConfig & { isDeleted?: boolean }>) {
      const idx = providers.findIndex((p) => p.id === r.id)
      if (idx >= 0 && r.updatedAt < providers[idx].updatedAt) continue
      if (r.isDeleted) {
        if (idx >= 0) {
          const wasActive = !providers[idx].isDeleted
          providers[idx] = { ...providers[idx], isDeleted: true, isDefault: false, syncStatus: 1, updatedAt: r.updatedAt }
          if (wasActive) result.providersMerged++
        }
        continue
      }
      if (idx >= 0) {
        providers[idx] = {
          ...providers[idx],
          ...r,
          apiKey: providers[idx].apiKey,
          isDefault: providers[idx].isDefault,
          isDeleted: false,
          syncStatus: 1,
        }
      } else {
        providers.push({
          ...r,
          apiKey: '',
          isDefault: Boolean(r.isDefault),
          isDeleted: false,
          syncStatus: 1,
        })
      }
      result.providersMerged++
    }
    const activeProviders = providers.filter((p) => !p.isDeleted)
    if (activeProviders.length > 0) {
      const defaults = activeProviders.filter((p) => p.isDefault)
      if (defaults.length === 0) {
        const top = [...activeProviders].sort((a, b) => b.updatedAt - a.updatedAt)[0]
        if (top) top.isDefault = true
      } else if (defaults.length > 1) {
        const keep = [...defaults].sort((a, b) => b.updatedAt - a.updatedAt)[0]
        activeProviders.forEach((p) => {
          p.isDefault = p.id === keep.id
        })
      }
    }
    writeLocal(STORAGE_KEYS.providers, providers)

    const sessions = readLocal<ChatSession[]>(STORAGE_KEYS.sessions, [])
    const messages = readLocal<ChatMessage[]>(STORAGE_KEYS.messages, [])
    for (const r of payload.sessions as unknown as Array<ChatSession & { isDeleted?: boolean }>) {
      const idx = sessions.findIndex((s) => s.id === r.id)
      if (idx >= 0 && r.updatedAt < sessions[idx].updatedAt) continue
      if (r.isDeleted) {
        if (idx >= 0) {
          const wasActive = !sessions[idx].isDeleted
          sessions[idx] = { ...sessions[idx], isDeleted: true, syncStatus: 1, updatedAt: r.updatedAt }
          messages.forEach((m) => {
            if (m.sessionId === r.id && !m.isDeleted && (m.updatedAt ?? m.createdAt) <= r.updatedAt) {
              m.isDeleted = true
              m.syncStatus = 1
              m.updatedAt = r.updatedAt
            }
          })
          if (wasActive) result.sessionsMerged++
        }
        continue
      }
      if (idx >= 0) {
        sessions[idx] = { ...sessions[idx], ...r, isDeleted: false, syncStatus: 1 }
      } else {
        sessions.push({ ...r, isDeleted: false, syncStatus: 1 })
      }
      result.sessionsMerged++
    }
    writeLocal(STORAGE_KEYS.sessions, sessions)

    for (const r of payload.messages as unknown as Array<ChatMessage & { isDeleted?: boolean }>) {
      const remoteUpdated = r.updatedAt ?? r.createdAt
      const idx = messages.findIndex((m) => m.id === r.id)
      if (idx >= 0 && remoteUpdated < (messages[idx].updatedAt ?? messages[idx].createdAt)) continue
      if (r.isDeleted) {
        if (idx >= 0) {
          const wasActive = !messages[idx].isDeleted
          messages[idx] = { ...messages[idx], isDeleted: true, syncStatus: 1, updatedAt: remoteUpdated }
          if (wasActive) result.messagesMerged++
        }
        continue
      }
      if (!sessions.some((s) => s.id === r.sessionId && !s.isDeleted)) continue
      const merged: ChatMessage = { ...r, isDeleted: false, syncStatus: 1, updatedAt: remoteUpdated }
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
