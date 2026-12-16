import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

import { beforeAll, describe, expect, it } from "vitest"

import {
  baselineOverlay,
  canonicalKey,
  collectScanFiles,
  compareToBaseline,
  entriesOf,
  HYGIENE_RULES,
  mergeBaselines,
  scanFiles,
  type Baseline,
  type Violation,
} from "./scan"

const REPO_ROOT = resolve(__dirname, "..", "..", "..", "..", "..", "..")
const SCAN_ROOTS = ["apps/api/src", "apps/api/test", "catalog"]
// Dois arquivos: o baseline do template (plataforma — o `copier update` o
// reescreve) e o overlay do produto (do produto — `_skip_if_exists`, um update
// nunca o toca). O que a regra enxerga é a soma dos dois.
const BASELINE_PATH = resolve(__dirname, "harness-hygiene-baseline.json")
const PRODUCT_BASELINE_PATH = resolve(
  __dirname,
  "harness-hygiene-baseline.product.json"
)

const files = collectScanFiles(REPO_ROOT, SCAN_ROOTS)
const violations: Violation[] = scanFiles(REPO_ROOT, files)

function currentBaseline(): Baseline {
  const baseline: Baseline = {}
  for (const violation of violations) {
    const key = canonicalKey(violation.file)
    const rules = baseline[key] ?? {}
    rules[violation.rule] = (rules[violation.rule] ?? 0) + 1
    baseline[key] = rules
  }
  return Object.fromEntries(
    Object.entries(baseline).sort(([a], [b]) => a.localeCompare(b))
  )
}

function readBaselineFile(path: string): Baseline {
  return existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as Baseline)
    : {}
}

function loadBaseline(): Baseline {
  return mergeBaselines(
    readBaselineFile(BASELINE_PATH),
    readBaselineFile(PRODUCT_BASELINE_PATH)
  )
}

function writeBaseline(path: string, baseline: Baseline): void {
  writeFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`)
}

describe("harness-hygiene — os bans de duplicação sobre a árvore", () => {
  // `HYGIENE_BASELINE=write` regrava só o overlay do produto: o que a árvore
  // tem além do baseline do template. `write-template` regrava o baseline do
  // template inteiro — é para quem mantém o template, nunca para um produto.
  beforeAll(() => {
    const mode = process.env.HYGIENE_BASELINE
    if (mode === "write-template") {
      writeBaseline(BASELINE_PATH, currentBaseline())
      writeBaseline(PRODUCT_BASELINE_PATH, {})
    } else if (mode === "write") {
      writeBaseline(
        PRODUCT_BASELINE_PATH,
        baselineOverlay(currentBaseline(), readBaselineFile(BASELINE_PATH))
      )
    }
  })

  it("a varredura enxerga a árvore e ignora o stage do catálogo", () => {
    expect(files.length).toBeGreaterThan(200)
    expect(files.filter((file) => file.includes(".catalog-stage"))).toEqual([])
    expect(files).toContain("apps/api/src/shared/test/e2e/app.ts")
  })

  it("o helper de entrada que a varredura alcança está atrás do barrel, no layout que esta árvore tiver", () => {
    const keys = files.map(canonicalKey)
    // No template as entradas moram em `catalog/<entrada>/api/`; num filho, em
    // `apps/api/src/modules/<entrada>/`. A regra cobrada é a de
    // `.agents/skills/testing/SKILL.md` § *Entry `testing/` convention*: a entrada **que
    // traz helper de teste** guarda tudo atrás de um `index.ts`, nunca um
    // import de arquivo solto. Entrada que não traz helper nenhum não deve
    // barril algum e o laço a pula — como pula um filho kernel-only, sem
    // entrada alguma. Que os dois layouts (e a variante) colapsem na mesma
    // chave está coberto contra fixtures em `scan.spec.ts`.
    for (const entry of entriesOf(files)) {
      const prefix = `module:${entry}/testing/`
      if (!keys.some((key) => key.startsWith(prefix))) continue
      expect(keys).toContain(`${prefix}index.ts`)
    }
  })

  it("todo ban do scanner tem um it neste arquivo", () => {
    const covered = HYGIENE_RULES.map((rule) => rule.id)
    expect(covered).toEqual([
      "single-testing-module",
      "no-local-helper",
      "no-harness-literal",
      "pool-owned-by-harness",
      "typed-deps",
      "no-unsafe-cast",
      "no-from-props",
      "no-container-in-int-spec",
      "no-sleep-as-proof",
      "runner-setup-allowlist",
    ])
  })

  it("HRN-01 — um único bootstrap do Nest em toda a árvore", () => {
    const { unrecorded, stale } = compareToBaseline(
      "single-testing-module",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("HRN-06 — nenhuma redefinição local de helper do harness", () => {
    const { unrecorded, stale } = compareToBaseline(
      "no-local-helper",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("HRN-06 — byte do PNG, origem web e senha literal só no harness e nos barrels", () => {
    const { unrecorded, stale } = compareToBaseline(
      "no-harness-literal",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("HRN-05 — o pool é do harness, nunca aberto dentro de um caso", () => {
    const { unrecorded, stale } = compareToBaseline(
      "pool-owned-by-harness",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("UNT-01 — as dependências de um spec são tipadas", () => {
    const { unrecorded, stale } = compareToBaseline(
      "typed-deps",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("UNT-01 — as never e as unknown as só sob shared/test/**", () => {
    const { unrecorded, stale } = compareToBaseline(
      "no-unsafe-cast",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("UNT-03 — nenhum fromProps( num spec fora do barrel", () => {
    const { unrecorded, stale } = compareToBaseline(
      "no-from-props",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("HRN-02 — nenhum GenericContainer num int-spec", () => {
    const { unrecorded, stale } = compareToBaseline(
      "no-container-in-int-spec",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("HRN-03 — nenhum setTimeout ou laço à mão como prova de efeito", () => {
    const { unrecorded, stale } = compareToBaseline(
      "no-sleep-as-proof",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })

  it("ENT-05 — test/setup/ tem só o plumbing do runner", () => {
    const { unrecorded, stale } = compareToBaseline(
      "runner-setup-allowlist",
      violations,
      loadBaseline(),
      files
    )
    expect(unrecorded).toEqual([])
    expect(stale).toEqual([])
  })
})
