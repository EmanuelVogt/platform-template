import { afterEach, describe, expect, it, vi } from "vitest"
import { ZodError } from "zod"

type RuntimeEnvWindow = { __ENV__?: Record<string, string> }

describe("env", () => {
  const originalValue = process.env.NEXT_PUBLIC_API_URL

  afterEach(() => {
    vi.unstubAllGlobals()
    process.env.NEXT_PUBLIC_API_URL = originalValue
    delete (window as RuntimeEnvWindow).__ENV__
    vi.resetModules()
  })

  it("apiUrl relê o process.env a cada acesso no cliente sem window.__ENV__", async () => {
    const { env } = await import("./env")
    process.env.NEXT_PUBLIC_API_URL = "https://api.later.test"
    expect(env.apiUrl).toBe("https://api.later.test")
  })

  it("no cliente não toca em process.env (no browser não existe) e devolve window.__ENV__", async () => {
    ;(window as RuntimeEnvWindow).__ENV__ = {
      NEXT_PUBLIC_API_URL: "https://api.browser.test",
    }
    vi.stubGlobal(
      "process",
      new Proxy(process, {
        get(target, key) {
          if (key === "env") throw new TypeError("process.env no browser")
          return Reflect.get(target, key) as unknown
        },
      })
    )
    const { env } = await import("./env")
    expect(env.apiUrl).toBe("https://api.browser.test")
  })

  it("window.__ENV__ (runtime) vence o NEXT_PUBLIC_API_URL de build-time", async () => {
    ;(window as RuntimeEnvWindow).__ENV__ = {
      NEXT_PUBLIC_API_URL: "https://api.runtime.test",
    }
    const { env } = await import("./env")
    expect(env.apiUrl).toBe("https://api.runtime.test")
  })

  it("expõe apiUrl a partir de NEXT_PUBLIC_API_URL no boot do vitest", async () => {
    const { env } = await import("./env")
    expect(env.apiUrl).toBe("http://localhost:3000")
  })

  it("lança ZodError em pt-BR quando NEXT_PUBLIC_API_URL está ausente", async () => {
    vi.resetModules()
    delete process.env.NEXT_PUBLIC_API_URL
    let caught: unknown
    try {
      await import("./env")
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ZodError)
    expect((caught as ZodError).issues[0]?.message).toBe("Campo obrigatório.")
  })

  it("trata NEXT_PUBLIC_API_URL vazio como ausente", async () => {
    vi.resetModules()
    process.env.NEXT_PUBLIC_API_URL = ""
    let caught: unknown
    try {
      await import("./env")
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ZodError)
    expect((caught as ZodError).issues[0]?.message).toBe("Campo obrigatório.")
  })

  it("lança ZodError em pt-BR quando NEXT_PUBLIC_API_URL não é uma URL válida", async () => {
    vi.resetModules()
    process.env.NEXT_PUBLIC_API_URL = "nao-e-uma-url"
    let caught: unknown
    try {
      await import("./env")
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ZodError)
    expect((caught as ZodError).issues[0]?.message).toBe("URL inválido")
  })
})
