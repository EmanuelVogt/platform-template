import { afterEach, describe, expect, it, vi } from "vitest"

async function loadEnv() {
  vi.resetModules()
  return (await import("./env")).env
}

type RuntimeEnvWindow = { __ENV__?: Record<string, string> }

describe("env", () => {
  afterEach(() => {
    delete (window as RuntimeEnvWindow).__ENV__
  })

  it("exige VITE_API_URL no boot do vitest", async () => {
    expect((await loadEnv()).VITE_API_URL).toBe("http://localhost:3000")
  })

  it("o valor de runtime (window.__ENV__) vence o de build-time", async () => {
    ;(window as RuntimeEnvWindow).__ENV__ = {
      VITE_API_URL: "https://api.runtime.test",
    }
    expect((await loadEnv()).VITE_API_URL).toBe("https://api.runtime.test")
  })
})
