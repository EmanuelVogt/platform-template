export type ConnectionEvent = { data: { type: "new" | "ping" } }

export type ConnectionObserver = {
  next(event: ConnectionEvent): void
  complete(): void
}

export type SseConnection = {
  subscribe(observer: ConnectionObserver): () => void
  close(): void
}

export interface ConnectionRegistryPort {
  register(recipientId: string): SseConnection
  notifyNew(recipientId: string): void
}

export const CONNECTION_REGISTRY = Symbol("CONNECTION_REGISTRY")
