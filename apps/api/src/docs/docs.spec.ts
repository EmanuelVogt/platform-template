import { describe, expect, it } from "vitest"

import { shouldMountDocs } from "./docs"

describe("shouldMountDocs", () => {
  it("DOCS_ENABLED=false → não monta", () => {
    expect(shouldMountDocs({ DOCS_ENABLED: false })).toBe(false)
  })

  it("DOCS_ENABLED=true → monta", () => {
    expect(shouldMountDocs({ DOCS_ENABLED: true })).toBe(true)
  })
})
