import type { SseConnectionRegistry } from "./sse-connection-registry"
import type { RealtimePublisherPort } from "../../domain/ports/realtime-publisher.port"

/** Sem `REDIS_URL`: o nudge só alcança as conexões SSE desta instância. */
export class LocalRealtimePublisher implements RealtimePublisherPort {
  constructor(private readonly registry: SseConnectionRegistry) {}

  publishNew(recipientId: string): Promise<void> {
    this.registry.notifyNew(recipientId)
    return Promise.resolve()
  }
}
