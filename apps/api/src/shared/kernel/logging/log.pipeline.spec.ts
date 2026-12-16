import { DrizzleQueryError } from "drizzle-orm/errors"
import pino from "pino"
import { describe, expect, it } from "vitest"

import { logFormatters, redactConfig } from "./log.redact"
import { logSerializers } from "./log.serializers"

function capture(): { logger: pino.Logger; out: () => string } {
  const lines: string[] = []
  const logger = pino(
    {
      redact: redactConfig,
      formatters: logFormatters,
      serializers: logSerializers,
    },
    { write: (s) => lines.push(s) }
  )
  return { logger, out: () => lines.join("") }
}

describe("pipeline de log — qualquer profundidade, sem distinção de caixa", () => {
  it("redige a 8 níveis e com caixa diferente", () => {
    const { logger, out } = capture()
    logger.info(
      { a: { b: { c: { d: { e: { f: { g: { Secret: "fundo" } } } } } } } },
      "x"
    )
    logger.info({ Authorization: "Bearer maiusculo", EMAIL: "a@b.com" }, "x")
    expect(out()).not.toContain("fundo")
    expect(out()).not.toContain("Bearer maiusculo")
    expect(out()).not.toContain("a@b.com")
  })

  it("redige segredo fundo dentro de err sem perder message/stack", () => {
    const { logger, out } = capture()
    const err = Object.assign(new Error("upstream falhou"), {
      response: {
        config: { headers: { Authorization: "Bearer cliente-http" } },
      },
    })
    logger.error({ err }, "x")
    expect(out()).not.toContain("cliente-http")
    expect(out()).toContain("upstream falhou")
    expect(out()).toContain('"stack"')
  })

  it("não deixa params de DrizzleQueryError chegarem à linha", () => {
    const { logger, out } = capture()
    const err = new DrizzleQueryError(
      "insert into u (email) values ($1)",
      ["alice@example.com"],
      new Error("duplicate key")
    )
    logger.error({ err }, "x")
    expect(out()).not.toContain("alice@example.com")
    expect(out()).toContain("duplicate key")
  })
})
