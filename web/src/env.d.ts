/// <reference types="vite/client" />

export {}

declare global {
  interface AndroidBridgeApi {
    getProviders(): string
    saveProvider(providerJson: string): string
    deleteProvider(id: string): boolean

    getSessions(): string
    createSession(sessionJson: string): string
    updateSession(sessionJson: string): string
    deleteSession(id: string): boolean

    getMessages(sessionId: String): string
    addMessage(messageJson: string): string
    updateMessage(messageJson: string): string
    deleteMessage(id: string): boolean
    clearSessionMessages(sessionId: string): boolean

    getSettings(): string
    saveSetting(key: string, value: string): boolean
    getDbStats(): string
    exportAllJson(): string

    getPendingSync(): string
    markSynced(idsJson: string): boolean
    applyRemoteSync(payloadJson: string): string

    startChatStream(requestId: string, payloadJson: string): void
    abortChatStream(requestId: string): void
    fetchModels(requestId: string, baseUrl: string, apiKey: string): void

    copyText(text: string): boolean
    setSystemBarAppearance(isDark: boolean, bgColorHex: string): void
  }

  interface Window {
    AndroidBridge?: AndroidBridgeApi
    __onNativeEvent?: (eventJson: string) => void
    __onAndroidBack?: () => string
  }
}
