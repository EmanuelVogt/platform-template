import { readdirSync, readFileSync, statSync } from "node:fs"
import { relative, resolve, sep } from "node:path"

import { describe, expect, it } from "vitest"

const REPO_ROOT = resolve(__dirname, "..", "..", "..", "..", "..", "..")
const SCAN_ROOTS = ["apps/api/src", "catalog"]

// Sinais in-process do kernel (não são eventos de domínio): o limiter degradado
// é emitido no barramento e um módulo de auditoria o escuta. Um erro do
// listener NÃO deve virar retry — não há linha de outbox por trás. Entrar aqui
// é decisão de design: o motivo vai ao lado.
const IN_PROCESS_EMITTERS = [
  "shared/kernel/rate-limit/resilient-rate-limiter.ts",
]
const IN_PROCESS_LISTENERS = ["rate-limiter-outage.listener.ts"]

const IGNORED = /(?:^|\/)(?:node_modules|dist|coverage|\.catalog-stage)(?:\/|$)/
const NON_PRODUCTION = /\.(?:spec|int-spec|e2e-spec|test)\.tsx?$|\/testing\//
const BARE_ON_EVENT = /@OnEvent\s*\(/
const DIRECT_EMIT = /\bemitter\s*\.\s*emit\s*\(/

function collect(dir: string, out: string[] = []): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of entries) {
    const abs = resolve(dir, name)
    if (IGNORED.test(abs.split(sep).join("/"))) continue
    if (statSync(abs).isDirectory()) collect(abs, out)
    else if (name.endsWith(".ts") && !NON_PRODUCTION.test(abs)) out.push(abs)
  }
  return out
}

const files = SCAN_ROOTS.flatMap((root) =>
  collect(resolve(REPO_ROOT, root))
).map((abs) => ({
  path: relative(REPO_ROOT, abs).split(sep).join("/"),
  text: readFileSync(abs, "utf8"),
}))

const endsWithAny = (path: string, suffixes: string[]): boolean =>
  suffixes.some((suffix) => path.endsWith(suffix))

describe("conformance dos handlers de evento", () => {
  it("a varredura enxerga código de produção", () => {
    expect(files.length).toBeGreaterThan(50)
  })

  it("handler em event-handlers/ usa @OnOutboxEvent, nunca @OnEvent cru (erro engolido = evento perdido)", () => {
    const offenders = files
      .filter((f) => f.path.includes("/event-handlers/"))
      .filter((f) => BARE_ON_EVENT.test(f.text))
      .map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it("@OnEvent cru só nos listeners de sinal in-process declarados", () => {
    const offenders = files
      .filter((f) => BARE_ON_EVENT.test(f.text))
      .filter((f) => !f.path.endsWith("on-outbox-event.decorator.ts"))
      .filter((f) => !endsWithAny(f.path, IN_PROCESS_LISTENERS))
      .map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it("emitter.emit direto só nos emissores in-process declarados (Golden Rule 5)", () => {
    const offenders = files
      .filter((f) => DIRECT_EMIT.test(f.text))
      .filter((f) => !endsWithAny(f.path, IN_PROCESS_EMITTERS))
      .map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it("a allowlist não guarda emissor morto", () => {
    for (const emitter of IN_PROCESS_EMITTERS) {
      expect(files.some((f) => f.path.endsWith(emitter))).toBe(true)
    }
  })
})
