import { renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import {
  DEFAULT_ERROR_COPY,
  registerErrorCopy,
  useErrorCopy,
} from "./error-copy"

describe("error-copy", () => {
  it("default pt-BR, trocável pelo produto", () => {
    expect(renderHook(() => useErrorCopy()).result.current).toBe(
      DEFAULT_ERROR_COPY
    )
    const copy = { title: "Oops", body: "Try again", retry: "Retry" }
    registerErrorCopy(() => copy)
    expect(renderHook(() => useErrorCopy()).result.current).toBe(copy)
  })
})
