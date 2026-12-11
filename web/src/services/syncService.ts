import { bridge } from './bridge'
import type {
  AuthUserResponse,
  CloudStats,
  PullSyncResponse,
  SyncConfig,
} from '../types/chat'

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

async function request<T>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.token) headers.Authorization = `Bearer ${options.token}`

  const resp = await fetch(`${normalizeUrl(baseUrl)}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })
  const text = await resp.text()
  let data: unknown = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = {}
  }
  if (!resp.ok) {
    const msg = (data as { error?: string }).error || `HTTP ${resp.status}`
    throw new Error(msg)
  }
  return data as T
}

export async function testBackendConnection(
  config: Pick<SyncConfig, 'backendUrl'>
): Promise<{ ok: boolean; message: string }> {
  const url = normalizeUrl(config.backendUrl)
  if (!url) {
    return { ok: false, message: '请先填写后端服务地址' }
  }
  try {
    const resp = await fetch(`${url}/health`, { method: 'GET' })
    if (!resp.ok) {
      return { ok: false, message: `HTTP ${resp.status} ${resp.statusText}` }
    }
    return { ok: true, message: '后端服务连接正常' }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : '无法连接到后端服务',
    }
  }
}

export function registerAccount(baseUrl: string, username: string, password: string) {
  return request<AuthUserResponse>(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { username, password },
  })
}

export function loginAccount(baseUrl: string, username: string, password: string) {
  return request<AuthUserResponse>(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { username, password },
  })
}

export function fetchCurrentUser(baseUrl: string, token: string) {
  return request<{ user: AuthUserResponse['user']; stats: CloudStats }>(baseUrl, '/api/auth/me', {
    token,
  })
}

export interface SyncOutcome {
  pushed: number
  pulled: number
  serverTime: number
  nextCursor: number
}

/**
 * Bidirectional sync:
 * 1. push local rows with sync_status = 0 (API keys are never included)
 * 2. mark them as synced (only if not modified during flight)
 * 3. pull everything changed on the server since syncCursor and merge into local SQLite
 */
export async function syncWithBackend(
  baseUrl: string,
  token: string,
  syncCursor: number
): Promise<SyncOutcome> {
  const pending = bridge.getPendingSync()
  const pushedCount =
    pending.providers.length + pending.sessions.length + pending.messages.length

  if (pushedCount > 0) {
    await request(baseUrl, '/api/sync/push', { method: 'POST', token, body: pending })
    bridge.markSynced({
      providerIds: pending.providers.map((p) => ({
        id: String(p.id),
        updatedAt: Number(p.updatedAt ?? p.createdAt ?? 0),
      })),
      sessionIds: pending.sessions.map((s) => ({
        id: String(s.id),
        updatedAt: Number(s.updatedAt ?? s.createdAt ?? 0),
      })),
      messageIds: pending.messages.map((m) => ({
        id: String(m.id),
        updatedAt: Number(m.updatedAt ?? m.createdAt ?? 0),
      })),
    })
  }

  const since = syncCursor || 0
  const pulled = await request<PullSyncResponse>(baseUrl, `/api/sync/pull?since=${since}`, { token })
  const merge = bridge.applyRemoteSync(pulled)

  return {
    pushed: pushedCount,
    pulled: merge.providersMerged + merge.sessionsMerged + merge.messagesMerged,
    serverTime: pulled.serverTime,
    nextCursor: pulled.nextCursor ?? pulled.serverTime,
  }
}
