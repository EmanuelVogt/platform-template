import { createServer } from "node:http"

import { afterEach, describe, expect, it } from "vitest"

import { listenOnLoopback } from "./loopback-listen"

import type { AddressInfo } from "node:net"

describe("listenOnLoopback", () => {
  const servers: ReturnType<typeof createServer>[] = []

  function newServer() {
    const server = createServer((_req, res) => {
      res.end("ok")
    })
    servers.push(server)
    return server
  }

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => {
              resolve()
            })
          })
      )
    )
  })

  it("binds the server to 127.0.0.1 on an ephemeral port", async () => {
    const server = newServer()

    await listenOnLoopback(server)

    const address = server.address() as AddressInfo
    expect(address.address).toBe("127.0.0.1")
    expect(address.port).toBeGreaterThan(0)
  })

  it("makes address() available synchronously after the await", async () => {
    const server = newServer()
    expect(server.address()).toBeNull()

    await listenOnLoopback(server)

    expect(server.address()).not.toBeNull()
  })

  it("keeps the bound address when a spec calls listen again", async () => {
    const server = newServer()
    await listenOnLoopback(server)
    const before = server.address()

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve)
    })

    expect(server.address()).toEqual(before)
  })

  it("answers a plain http request over loopback", async () => {
    const server = newServer()
    await listenOnLoopback(server)
    const { port } = server.address() as AddressInfo

    const res = await fetch(`http://127.0.0.1:${String(port)}/`)

    expect(await res.text()).toBe("ok")
  })
})
