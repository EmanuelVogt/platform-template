import { afterEach, describe, expect, it, vi } from "vitest"

describe("env no servidor", () => {
  const original = process.env.NEXT_PUBLIC_API_URL

  afterEach(() => {
    process.env.NEXT_PUBLIC_API_URL = original
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("apiUrl lê o process.env do runtime a cada acesso, não o valor do import", async () => {
    vi.stubGlobal("window", undefined)
    process.env.NEXT_PUBLIC_API_URL = "http://placeholder.build"
    const { env } = await import("./env")
    expect(env.apiUrl).toBe("http://placeholder.build")

    process.env.NEXT_PUBLIC_API_URL = "https://api.runtime.test"
    expect(env.apiUrl).toBe("https://api.runtime.test")
  })
})
