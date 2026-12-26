import { createServer } from "node:net"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import type { INestApplication } from "@nestjs/common"
import type { AddressInfo } from "node:net"

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

describe("bootstrap (e2e)", () => {
  let app: INestApplication
  let port: number

  beforeAll(async () => {
    port = await freePort()
    process.env.PORT = String(port)
    // Import tardio: `env()` memoiza no primeiro uso, que acontece ao carregar o app.
    const { bootstrap } = await import("../src/main.js")
    app = await bootstrap()
  })

  afterAll(async () => {
    await app.close()
  })

  it("escuta na PORT com a segurança aplicada", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/health`)

    expect(res.status).toBe(200)
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
  })
})
