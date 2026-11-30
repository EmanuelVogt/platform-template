import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import vm from "node:vm"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

const SCRIPT = path.resolve(import.meta.dirname, "../docker/40-runtime-env.sh")

let dir: string
let target: string

function run(apiUrl?: string) {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    ENV_JS_PATH: target,
  }
  if (apiUrl !== undefined) env.VITE_API_URL = apiUrl
  return spawnSync("sh", [SCRIPT], { env, encoding: "utf8" })
}

function evaluate() {
  const sandbox: { window: { __ENV__?: Record<string, string> } } = {
    window: {},
  }
  vm.runInNewContext(readFileSync(target, "utf8"), sandbox)
  return sandbox.window.__ENV__
}

describe("40-runtime-env.sh", () => {
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "runtime-env-"))
    target = path.join(dir, "env.js")
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("escreve window.__ENV__ com a URL do runtime", () => {
    const result = run("https://api.example.com")
    expect(result.status).toBe(0)
    expect(evaluate()).toEqual({ VITE_API_URL: "https://api.example.com" })
  })

  it("escapa aspas e barras como JSON", () => {
    const tricky = String.raw`https://x.test/a"b\c`
    expect(run(tricky).status).toBe(0)
    expect(evaluate()).toEqual({ VITE_API_URL: tricky })
  })

  it("sai com erro citando VITE_API_URL quando ausente ou vazia", () => {
    for (const value of [undefined, ""]) {
      const result = run(value)
      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("VITE_API_URL")
    }
  })
})
