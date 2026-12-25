import { describe, expect, it } from "vitest"

import { isTransientTransactionError, isUniqueViolation } from "./pg-errors"

describe("isUniqueViolation", () => {
  it("detecta código 23505 no erro direto", () => {
    expect(isUniqueViolation({ code: "23505" })).toBe(true)
  })

  it("detecta código 23505 em cause (DrizzleQueryError)", () => {
    expect(isUniqueViolation({ cause: { code: "23505" } })).toBe(true)
  })

  it("retorna false para outros erros", () => {
    expect(isUniqueViolation({ code: "23503" })).toBe(false)
    expect(isUniqueViolation(new Error("fail"))).toBe(false)
    expect(isUniqueViolation(null)).toBe(false)
  })
})

describe("isTransientTransactionError", () => {
  it.each(["40001", "40P01"])("detecta %s no erro direto", (code) => {
    expect(isTransientTransactionError({ code })).toBe(true)
  })

  it("detecta o código sob um erro da aplicação que embrulha o do drizzle", () => {
    const driver = Object.assign(new Error("deadlock detected"), {
      code: "40P01",
    })
    const query = new Error("Failed query", { cause: driver })
    const app = new Error("falha ao gravar", { cause: query })

    expect(isTransientTransactionError(app)).toBe(true)
  })

  it("retorna false para outros erros", () => {
    expect(isTransientTransactionError({ code: "23505" })).toBe(false)
    expect(isTransientTransactionError(new Error("fail"))).toBe(false)
    expect(isTransientTransactionError(null)).toBe(false)
  })

  it("termina numa cadeia de cause circular", () => {
    const circular: { cause?: unknown } = {}
    circular.cause = circular

    expect(isTransientTransactionError(circular)).toBe(false)
  })
})
