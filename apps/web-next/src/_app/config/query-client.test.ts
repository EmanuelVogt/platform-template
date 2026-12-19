import { MutationObserver } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"

import { queryClient, registerMutationErrorHandler } from "./query-client"

import type { MutationErrorHandler } from "./query-client"

async function failMutation(meta?: { inlineError?: boolean }) {
  const failure = new Error("falhou")
  const observer = new MutationObserver(queryClient, {
    mutationFn: () => Promise.reject(failure),
    meta,
  })
  await observer.mutate().catch(() => undefined)
  return failure
}

describe("queryClient", () => {
  it("aplica defaults conservadores de cache", () => {
    const defaults = queryClient.getDefaultOptions().queries
    expect(defaults?.staleTime).toBe(10_000)
    expect(defaults?.gcTime).toBe(5 * 60_000)
    expect(defaults?.retry).toBe(1)
    expect(defaults?.refetchOnWindowFocus).toBe(true)
    expect(defaults?.refetchOnReconnect).toBe(true)
  })
})

describe("registerMutationErrorHandler", () => {
  afterEach(() => {
    registerMutationErrorHandler(undefined)
  })

  it("sem handler registrado a falha da mutation não faz nada", async () => {
    await expect(failMutation()).resolves.toBeInstanceOf(Error)
  })

  it("chama o handler com o erro e a mutation", async () => {
    const handler = vi.fn<MutationErrorHandler>()
    registerMutationErrorHandler(handler)

    const failure = await failMutation({ inlineError: false })

    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0]?.[0]).toBe(failure)
    expect(handler.mock.calls[0]?.[1].meta).toEqual({ inlineError: false })
  })

  it("não chama o handler quando a mutation declara inlineError", async () => {
    const handler = vi.fn<MutationErrorHandler>()
    registerMutationErrorHandler(handler)

    await failMutation({ inlineError: true })

    expect(handler).not.toHaveBeenCalled()
  })
})
