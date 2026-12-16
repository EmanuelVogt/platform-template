import pino from "pino"
import { afterEach, describe, expect, it, vi } from "vitest"

import { RequestContext } from "../context/request-context"
import { AppLogger, LoggerFactory } from "../logging/logger.factory"

import { TrustProxyCheck } from "./trust-proxy.check"

const runtime = vi.hoisted(() => ({
  config: { NODE_ENV: "production", TRUST_PROXY_HOPS: 0 },
}))

vi.mock("../../config/env", () => ({ env: () => runtime.config }))

function warnsFor(config: { NODE_ENV: string; TRUST_PROXY_HOPS: number }) {
  runtime.config = config
  const warn = vi.spyOn(AppLogger.prototype, "warn")
  const factory = new LoggerFactory(
    new RequestContext(),
    pino({ level: "silent" })
  )
  new TrustProxyCheck(factory).onModuleInit()
  return warn
}

describe("TrustProxyCheck", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("avisa em produção com TRUST_PROXY_HOPS=0", () => {
    const warn = warnsFor({ NODE_ENV: "production", TRUST_PROXY_HOPS: 0 })
    expect(warn).toHaveBeenCalledWith(
      "trust_proxy.hops_zero",
      expect.anything()
    )
  })

  it("fica quieto com hops configurado", () => {
    expect(
      warnsFor({ NODE_ENV: "production", TRUST_PROXY_HOPS: 1 })
    ).not.toHaveBeenCalled()
  })

  it("fica quieto fora de produção", () => {
    expect(
      warnsFor({ NODE_ENV: "development", TRUST_PROXY_HOPS: 0 })
    ).not.toHaveBeenCalled()
  })
})
