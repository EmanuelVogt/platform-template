import { AxiosError } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  client,
  configureClient,
  getLastErrorCorrelationId,
  instance,
} from "./client"

import type {
  AxiosAdapter,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from "axios"

function respondWith(status: number, data: unknown): AxiosAdapter {
  return (config: InternalAxiosRequestConfig) => {
    const response: AxiosResponse = {
      data,
      status,
      statusText: String(status),
      headers: {},
      config,
    }
    if (status >= 400) {
      return Promise.reject(
        new AxiosError("failed", String(status), config, null, response)
      )
    }
    return Promise.resolve(response)
  }
}

function captureRequests(): InternalAxiosRequestConfig[] {
  const seen: InternalAxiosRequestConfig[] = []
  instance.defaults.adapter = (config) => {
    seen.push(config)
    return respondWith(200, {})(config)
  }
  return seen
}

function stubCookies(cookie: string) {
  vi.stubGlobal("document", { cookie })
}

describe("api-client transport", () => {
  beforeEach(() => {
    configureClient({ baseURL: "http://api.test" })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe("array serializer", () => {
    it("repeats the key for arrays instead of the axios `ids[]=` default", () => {
      const uri = instance.getUri({
        url: "/items",
        params: { ids: ["a", "b"] },
      })
      expect(uri).toBe("http://api.test/items?ids=a&ids=b")
    })

    it("serializes dates as ISO strings and objects as JSON", () => {
      const uri = instance.getUri({
        url: "/items",
        params: { at: new Date("2026-01-02T03:04:05.000Z"), f: { a: 1 } },
      })
      expect(uri).toBe(
        "http://api.test/items?at=2026-01-02T03%3A04%3A05.000Z&f=%7B%22a%22%3A1%7D"
      )
    })

    it("drops null and undefined and stringifies scalars", () => {
      const uri = instance.getUri({
        url: "/items",
        params: { q: "x y", page: 2, skip: undefined, none: null },
      })
      expect(uri).toBe("http://api.test/items?q=x+y&page=2")
    })
  })

  describe("CSRF double-submit", () => {
    it.each(["post", "put", "patch", "delete"] as const)(
      "reflects the cookie in X-CSRF-Token on %s",
      async (method) => {
        const seen = captureRequests()
        stubCookies("theme=dark; app_csrf=tok%20en")
        await client({ url: "/x", method: method.toUpperCase() as "POST" })
        expect(seen[0]?.headers.get("X-CSRF-Token")).toBe("tok en")
      }
    )

    it("never sends the header on a safe method", async () => {
      const seen = captureRequests()
      stubCookies("app_csrf=abc")
      await client({ url: "/x", method: "GET" })
      expect(seen[0]?.headers.has("X-CSRF-Token")).toBe(false)
    })

    it("omits the header when the cookie does not exist", async () => {
      const seen = captureRequests()
      stubCookies("theme=dark")
      await client({ url: "/x", method: "POST" })
      expect(seen[0]?.headers.has("X-CSRF-Token")).toBe(false)
    })

    it("omits the header outside the browser (no document)", async () => {
      const seen = captureRequests()
      await client({ url: "/x", method: "POST" })
      expect(seen[0]?.headers.has("X-CSRF-Token")).toBe(false)
    })

    it("follows a renamed cookie passed to configureClient", async () => {
      const seen = captureRequests()
      configureClient({ baseURL: "http://api.test", csrfCookieName: "my_csrf" })
      stubCookies("app_csrf=old; my_csrf=new")
      await client({ url: "/x", method: "POST" })
      expect(seen[0]?.headers.get("X-CSRF-Token")).toBe("new")
    })
  })

  describe("error handling", () => {
    it("keeps the correlationId of the last RFC 7807 error", async () => {
      instance.defaults.adapter = respondWith(500, { correlationId: "corr-1" })
      await expect(client({ url: "/x" })).rejects.toBeInstanceOf(AxiosError)
      expect(getLastErrorCorrelationId()).toBe("corr-1")
    })

    it("calls onUnauthorized with the failing url on every 401", async () => {
      const onUnauthorized = vi.fn()
      configureClient({ baseURL: "http://api.test", onUnauthorized })
      instance.defaults.adapter = respondWith(401, {})
      await expect(client({ url: "/auth/session" })).rejects.toBeInstanceOf(
        AxiosError
      )
      expect(onUnauthorized).toHaveBeenCalledExactlyOnceWith({
        url: "/auth/session",
      })
    })

    it("does not call onUnauthorized for other statuses", async () => {
      const onUnauthorized = vi.fn()
      configureClient({ baseURL: "http://api.test", onUnauthorized })
      instance.defaults.adapter = respondWith(403, {})
      await expect(client({ url: "/x" })).rejects.toBeInstanceOf(AxiosError)
      expect(onUnauthorized).not.toHaveBeenCalled()
    })
  })

  it("returns data, status, statusText and headers to the hooks", async () => {
    instance.defaults.adapter = respondWith(200, { ok: true })
    const result = await client<{ ok: boolean }>({ url: "/x" })
    expect(result.data).toEqual({ ok: true })
    expect(result.status).toBe(200)
    expect(result.statusText).toBe("200")
    expect(result.headers).toBeDefined()
  })
})
