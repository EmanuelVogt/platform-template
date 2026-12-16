import { describe, expect, it, vi } from "vitest"

import { mockOf } from "../shared/test/unit"

import {
  SCALAR_CDN_INTEGRITY,
  mountDocs,
  SCALAR_CDN_URL,
  shouldMountDocs,
  withScriptIntegrity,
} from "./docs"

import type { HttpServer, INestApplication } from "@nestjs/common"

vi.mock("@scalar/nestjs-api-reference", () => ({
  apiReference: () => () => undefined,
}))

describe("shouldMountDocs", () => {
  it("DOCS_ENABLED=false → não monta", () => {
    expect(shouldMountDocs({ DOCS_ENABLED: false })).toBe(false)
  })

  it("DOCS_ENABLED=true → monta", () => {
    expect(shouldMountDocs({ DOCS_ENABLED: true })).toBe(true)
  })
})

describe("bundle do Scalar fixado", () => {
  it("a URL carrega versão exata, nunca latest", () => {
    expect(SCALAR_CDN_URL).toMatch(/@scalar\/api-reference@\d+\.\d+\.\d+\//)
  })

  it("acrescenta integrity e crossorigin à tag do script", () => {
    const html = `<head></head><script src="${SCALAR_CDN_URL}"></script>`
    const out = withScriptIntegrity(html)
    expect(out).toContain(`integrity="${SCALAR_CDN_INTEGRITY}"`)
    expect(out).toContain('crossorigin="anonymous"')
  })
})

describe("mountDocs", () => {
  it("põe a CSP e reescreve o script do Scalar só em respostas string", async () => {
    const handlers: ((req: unknown, res: unknown, next: () => void) => void)[] =
      []
    const server = {
      use: (_path: string, handler: (typeof handlers)[number]) => {
        handlers.push(handler)
      },
    }
    const app = mockOf<INestApplication>({
      getHttpAdapter: vi.fn(() =>
        mockOf<HttpServer>({ getInstance: vi.fn(() => server) })
      ),
    })
    await mountDocs(app, {
      openapi: "3.0.0",
      info: { title: "t", version: "1" },
      paths: {},
    })

    const sent: unknown[] = []
    const headers: Record<string, string> = {}
    const res = {
      setHeader: (name: string, value: string) => {
        headers[name] = value
      },
      send: (body: unknown) => {
        sent.push(body)
        return res
      },
    }
    const next = vi.fn()
    handlers[0]?.({}, res, next)
    expect(next).toHaveBeenCalledOnce()
    expect(headers["Content-Security-Policy"]).toContain("cdn.jsdelivr.net")

    res.send(`<script src="${SCALAR_CDN_URL}"></script>`)
    const buffer = Buffer.from("x")
    res.send(buffer)
    expect(sent[0]).toContain(`integrity="${SCALAR_CDN_INTEGRITY}"`)
    expect(sent[1]).toBe(buffer)
  })
})
