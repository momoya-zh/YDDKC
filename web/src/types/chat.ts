export type ThemeMode = 'auto' | 'light' | 'dark'

export interface ProviderConfig {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  model: string
  systemPrompt: string
  temperature: number
  maxContext: number
  isDefault: boolean
  isDeleted?: boolean
  remoteId?: string | null
  syncStatus?: number
  createdAt: number
  updatedAt: number
}

export interface ChatSession {
  id: string
  title: string
  providerId: string
  model: string
  systemPrompt: string
  isDeleted?: boolean
  remoteId?: string | null
  syncStatus?: number
  createdAt: number
  updatedAt: number
  messageCount?: number
}

export type MessageRole = 'user' | 'assistant' | 'system'
export type MessageStatus = 'streaming' | 'done' | 'error'

export interface ChatMessage {
  id: string
  sessionId: string
  role: MessageRole
  content: string
  reasoning: string
  status: MessageStatus
  isDeleted?: boolean
  remoteId?: string | null
  syncStatus?: number
  createdAt: number
  updatedAt?: number
}

export interface DbStats {
  engine: string
  dbName: string
  dbPath: string
  dbVersion: number
  providerCount: number
  sessionCount: number
  messageCount: number
  pendingSyncCount: number
}

export interface SyncConfig {
  backendUrl: string
  enabled: boolean
  lastSyncAt: number | null
  syncCursor: number
  token: string
  username: string
}

export interface AuthUser {
  id: number
  username: string
  createdAt: number
}

export interface AuthUserResponse {
  token: string
  user: AuthUser
}

export interface CloudStats {
  providerCount: number
  sessionCount: number
  messageCount: number
}

export interface PendingSyncPayload {
  providers: Array<Record<string, unknown>>
  sessions: Array<Record<string, unknown>>
  messages: Array<Record<string, unknown>>
}

export interface PullSyncResponse {
  serverTime: number
  nextCursor?: number
  providers: Array<Record<string, unknown>>
  sessions: Array<Record<string, unknown>>
  messages: Array<Record<string, unknown>>
}

export interface SyncedItemRef {
  id: string
  updatedAt: number
}

export interface SyncMergeResult {
  providersMerged: number
  sessionsMerged: number
  messagesMerged: number
}

export type NativeEvent =
  | { type: 'chunk'; requestId: string; content: string }
  | { type: 'reasoning'; requestId: string; content: string }
  | { type: 'done'; requestId: string; aborted: boolean }
  | { type: 'error'; requestId: string; message: string }
  | { type: 'models'; requestId: string; models: string[] }
