import type { tracing } from "@opentelemetry/sdk-node"

type Span = tracing.Span

const URL_ATTRIBUTES = ["url.full", "http.url"] as const
const TARGET_ATTRIBUTES = ["http.target"] as const

function stripQuery(value: string): string {
  const index = value.indexOf("?")
  return index === -1 ? value : value.slice(0, index)
}

/**
 * Tira a query string dos atributos de URL que a instrumentation http grava na
 * abertura do span (`url.full`, `http.url`, `http.target`, `url.query`):
 * `?token=`/`?email=` não podem sair do processo pelo exporter OTLP.
 */
export class QueryRedactingSpanProcessor implements tracing.SpanProcessor {
  onStart(span: Span): void {
    const attributes = span.attributes
    for (const key of [...URL_ATTRIBUTES, ...TARGET_ATTRIBUTES]) {
      const value = attributes[key]
      if (typeof value === "string" && value.includes("?")) {
        span.setAttribute(key, stripQuery(value))
      }
    }
    if (typeof attributes["url.query"] === "string") {
      span.setAttribute("url.query", "[REDACTED]")
    }
  }

  onEnd(): void {
    // Nada a fazer: a redação acontece na abertura do span.
  }

  forceFlush(): Promise<void> {
    return Promise.resolve()
  }

  shutdown(): Promise<void> {
    return Promise.resolve()
  }
}
