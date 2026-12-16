import { tracing } from "@opentelemetry/sdk-node"
import { describe, expect, it } from "vitest"

import { QueryRedactingSpanProcessor } from "./query-redacting.processor"

function startSpan(attributes: Record<string, string>): tracing.Span {
  const provider = new tracing.BasicTracerProvider({
    spanProcessors: [new QueryRedactingSpanProcessor()],
  })
  return provider
    .getTracer("test")
    .startSpan("GET", { attributes }) as tracing.Span
}

describe("QueryRedactingSpanProcessor", () => {
  it("remove a query de url.full, http.url e http.target e mascara url.query", () => {
    const span = startSpan({
      "url.full": "https://api.test/x?token=abc",
      "http.url": "https://api.test/x?token=abc",
      "http.target": "/x?token=abc",
      "url.query": "token=abc",
      "http.method": "GET",
    })

    expect(span.attributes).toEqual({
      "url.full": "https://api.test/x",
      "http.url": "https://api.test/x",
      "http.target": "/x",
      "url.query": "[REDACTED]",
      "http.method": "GET",
    })
  })

  it("não toca em span sem query", () => {
    const span = startSpan({ "http.target": "/x" })
    expect(span.attributes).toEqual({ "http.target": "/x" })
  })

  it("onEnd, forceFlush e shutdown não fazem nada e resolvem", async () => {
    expect.assertions(1)
    const processor = new QueryRedactingSpanProcessor()
    processor.onEnd()
    await processor.forceFlush()
    await processor.shutdown()
    expect(processor).toBeInstanceOf(QueryRedactingSpanProcessor)
  })
})
