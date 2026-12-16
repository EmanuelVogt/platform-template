import { describe, expect, it } from "vitest"

import { OnOutboxEvent } from "./on-outbox-event.decorator"

type ListenerMeta = { event: string; options: { suppressErrors?: boolean } }

describe("OnOutboxEvent", () => {
  class Subject {
    @OnOutboxEvent("invoice.paid")
    handle(): void {
      return undefined
    }
  }

  it("registra o nome do evento com suppressErrors:false", () => {
    const handler = Object.getOwnPropertyDescriptor(Subject.prototype, "handle")
      ?.value as object
    const meta = Reflect.getMetadata("EVENT_LISTENER_METADATA", handler) as
      | ListenerMeta[]
      | undefined
    expect(meta?.[0]?.event).toBe("invoice.paid")
    expect(meta?.[0]?.options.suppressErrors).toBe(false)
  })
})
