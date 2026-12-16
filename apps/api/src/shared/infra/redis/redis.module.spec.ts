import { type Mock, describe, expect, it, vi } from "vitest"

import { RedisConnection } from "./redis.module"

import type { LoggerFactory } from "../../kernel/logging/logger.factory"
import type Redis from "ioredis"

const runtime = vi.hoisted(() => ({ nodeEnv: "production" }))

vi.mock("../../config/env", () => ({
  env: () => ({ NODE_ENV: runtime.nodeEnv }),
}))

function makeLoggerFactory(warn: Mock = vi.fn()): LoggerFactory {
  return {
    forModule: () => ({
      error: vi.fn(),
      warn,
      info: vi.fn(),
      debug: vi.fn(),
    }),
  } as unknown as LoggerFactory
}

function makeConnection(
  quit: Mock,
  connect: Mock = vi.fn().mockResolvedValue(undefined)
): {
  conn: RedisConnection
  disconnect: Mock
} {
  const disconnect = vi.fn()
  const redis = { quit, disconnect, on: vi.fn(), connect } as unknown as Redis
  return { conn: new RedisConnection(redis, makeLoggerFactory()), disconnect }
}

describe("RedisConnection sem REDIS_URL (client null)", () => {
  it("em produção avisa uma vez que o rate-limit vale por instância", () => {
    runtime.nodeEnv = "production"
    const warn = vi.fn()
    new RedisConnection(null, makeLoggerFactory(warn)).onModuleInit()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith("redis.not_configured", {
      effect: expect.stringContaining("rate-limit") as unknown,
    })
  })

  it("fora de produção sobe e desce sem aviso", async () => {
    runtime.nodeEnv = "development"
    const warn = vi.fn()
    const conn = new RedisConnection(null, makeLoggerFactory(warn))
    conn.onModuleInit()
    await conn.onApplicationShutdown()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe("RedisConnection.onModuleInit com client", () => {
  it("conecta no boot e engole a rejeição (o handler 'error' já loga)", async () => {
    const connect = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"))
    const { conn } = makeConnection(vi.fn(), connect)
    conn.onModuleInit()
    expect(connect).toHaveBeenCalledTimes(1)
    await Promise.resolve()
  })
})

describe("RedisConnection.onApplicationShutdown", () => {
  it("quit resolve → sem disconnect forçado", async () => {
    const { conn, disconnect } = makeConnection(vi.fn().mockResolvedValue("OK"))
    await conn.onApplicationShutdown()
    expect(disconnect).not.toHaveBeenCalled()
  })

  it("quit rejeita (socket ainda conectando) → não propaga e cai para disconnect", async () => {
    const quit = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Stream isn't writeable and enableOfflineQueue options is false"
        )
      )
    const { conn, disconnect } = makeConnection(quit)
    await expect(conn.onApplicationShutdown()).resolves.toBeUndefined()
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
})
