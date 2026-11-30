import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import vm from "node:vm"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

const SCRIPT = path.resolve(
  import.meta.dirname,
  "../../../docker-entrypoint.sh"
)

let dir: string
let target: string

function run(apiUrl?: string) {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: process.env.PATH ?? "",
    ENV_JS_PATH: target,
  }
  if (apiUrl !== undefined) env.NEXT_PUBLIC_API_URL = apiUrl
  return spawnSync("sh", [SCRIPT, "echo", "server-started"], {
    env,
    encoding: "utf8",
  })
}

function evaluate() {
  const sandbox: { window: { __ENV__?: Record<string, string> } } = {
    window: {},
  }
  vm.runInNewContext(readFileSync(target, "utf8"), sandbox)
  return sandbox.window.__ENV__
}

describe("docker-entrypoint.sh", () => {
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "runtime-env-"))
    target = path.join(dir, "env.js")
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("escreve window.__ENV__ com a URL do runtime e entrega ao comando", () => {
    const result = run("https://api.example.com")
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe("server-started")
    expect(evaluate()).toEqual({
      NEXT_PUBLIC_API_URL: "https://api.example.com",
    })
  })

  it("escapa aspas e barras como JSON", () => {
    const tricky = String.raw`https://x.test/a"b\c`
    expect(run(tricky).status).toBe(0)
    expect(evaluate()).toEqual({ NEXT_PUBLIC_API_URL: tricky })
  })

  it("sai com erro citando NEXT_PUBLIC_API_URL, sem iniciar o servidor, quando ausente ou vazia", () => {
    for (const value of [undefined, ""]) {
      const result = run(value)
      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("NEXT_PUBLIC_API_URL")
      expect(result.stdout).not.toContain("server-started")
    }
  })
})
