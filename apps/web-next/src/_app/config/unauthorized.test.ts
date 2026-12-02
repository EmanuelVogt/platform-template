import { afterEach, describe, expect, it, vi } from "vitest"

import { ROUTES } from "@/shared/config/routes"

import { queryClient } from "./query-client"
import {
  handleUnauthorized,
  registerUnauthorizedExemption,
} from "./unauthorized"

describe("handleUnauthorized", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    registerUnauthorizedExemption(() => false)
  })

  it("limpa o cache e manda para o login", () => {
    const assign = vi.fn()
    vi.stubGlobal("window", { location: { assign } })
    const clear = vi.spyOn(queryClient, "clear")

    handleUnauthorized({ url: "/v1/me" })

    expect(clear).toHaveBeenCalledOnce()
    expect(assign).toHaveBeenCalledWith(ROUTES.LOGIN)
  })

  it("respeita a isenção registrada pelo produto", () => {
    const assign = vi.fn()
    vi.stubGlobal("window", { location: { assign } })
    const clear = vi.spyOn(queryClient, "clear")
    registerUnauthorizedExemption(({ url }) => url === "/v1/publico")

    handleUnauthorized({ url: "/v1/publico" })

    expect(clear).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })

  it("no servidor só limpa o cache", () => {
    vi.stubGlobal("window", undefined)
    const clear = vi.spyOn(queryClient, "clear")

    handleUnauthorized({})

    expect(clear).toHaveBeenCalledOnce()
  })
})
