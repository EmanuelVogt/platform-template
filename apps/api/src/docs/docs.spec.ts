import { describe, expect, it } from "vitest"

import {
  SCALAR_CDN_INTEGRITY,
  SCALAR_CDN_URL,
  shouldMountDocs,
  withScriptIntegrity,
} from "./docs"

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
