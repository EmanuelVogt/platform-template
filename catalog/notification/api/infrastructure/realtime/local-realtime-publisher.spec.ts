import { describe, expect, it } from "vitest"

import { LocalRealtimePublisher } from "./local-realtime-publisher"
import { SseConnectionRegistry } from "./sse-connection-registry"

describe("LocalRealtimePublisher", () => {
  it("entrega o nudge direto às conexões desta instância", async () => {
    const registry = new SseConnectionRegistry()
    const events: unknown[] = []
    const conn = registry.register("u1")
    conn.subscribe({ next: (e) => events.push(e), complete: () => undefined })

    await new LocalRealtimePublisher(registry).publishNew("u1")

    expect(events).toEqual([{ data: { type: "new" } }])
    conn.close()
  })
})
