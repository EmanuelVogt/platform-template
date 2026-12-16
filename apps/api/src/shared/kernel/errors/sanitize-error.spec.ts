import { DrizzleQueryError } from "drizzle-orm/errors"
import { describe, expect, it } from "vitest"

import {
  safeErrorMessage,
  safeException,
  sanitizeError,
} from "./sanitize-error"

function queryError(cause?: Error): DrizzleQueryError {
  return new DrizzleQueryError(
    "insert into users (email) values ($1)",
    ["alice@example.com"],
    cause
  )
}

describe("sanitizeError", () => {
  it("troca DrizzleQueryError pela causa do driver, sem os parâmetros", () => {
    const driver = new Error("duplicate key value violates unique constraint")
    const safe = sanitizeError(queryError(driver))

    expect(safe).toBe(driver)
  })

  it("sem causa, mantém só o SQL", () => {
    const safe = sanitizeError(queryError()) as Error

    expect(safe.message).toBe(
      "Failed query: insert into users (email) values ($1)"
    )
    expect(safe.message).not.toContain("alice@example.com")
    expect(JSON.stringify(safe)).not.toContain("alice@example.com")
  })

  it("deixa erros comuns e valores não-Error intactos", () => {
    const plain = new Error("x")
    expect(sanitizeError(plain)).toBe(plain)
    expect(sanitizeError("texto")).toBe("texto")
    expect(sanitizeError(null)).toBeNull()
  })
})

describe("safeErrorMessage / safeException", () => {
  it("nunca devolve o valor de um parâmetro ligado", () => {
    expect(safeErrorMessage(queryError())).not.toContain("alice@example.com")
    expect(safeException(queryError()).message).not.toContain(
      "alice@example.com"
    )
  })

  it("converte não-Error em mensagem/Error", () => {
    expect(safeErrorMessage("boom")).toBe("boom")
    expect(safeException("boom")).toBeInstanceOf(Error)
  })
})
