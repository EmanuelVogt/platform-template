import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { listFiles } from "../shared/test/unit/source-survey"

const MODULES_DIR = join(__dirname, "..", "modules")

// Exceções conscientes: use cases que legitimamente não abrem tx própria. Cada
// entrada do catálogo carrega as suas na própria cópia deste guard.
const ALLOWLIST = new Set<string>([])

// Não aceita `.run(` (nem `txManager.run(`) como prova: `ctx.run(`/`als.run(` não
// provam transação, e `txManager.run` num método sem decorator esconde a tx curta.
// Quem faz IO externo e abre tx explícita declara `@NonTransactional("motivo")`.
// `@NonTransactional("motivo")` é a isenção que a entrada declara no próprio
// use case — o kernel não pode listar caminho de módulo na allowlist acima. Só
// vale com motivo literal: `@NonTransactional()` continua reprovando.
const TX_MARKER =
  /@Transactional\(|@ReadOnly\(|@NonTransactional\(\s*"[^"]+"\s*\)/

function useCaseFiles(): string[] {
  return listFiles(
    MODULES_DIR,
    (rel) => rel.endsWith(".use-case.ts") && rel.includes("/application/")
  )
}

function hasTxMarker(relPath: string): boolean {
  return TX_MARKER.test(readFileSync(join(MODULES_DIR, relPath), "utf8"))
}

describe("transactional-coverage — todo use case declara participação em tx", () => {
  const files = useCaseFiles()

  it("nenhum use case fora da allowlist sem @Transactional/@ReadOnly/@NonTransactional", () => {
    const offenders = files
      .filter((rel) => !ALLOWLIST.has(rel))
      .filter((rel) => !hasTxMarker(rel))
    expect(offenders).toEqual([])
  })

  it("allowlist sem entrada morta (arquivo existe e segue sem marcador)", () => {
    const stale = [...ALLOWLIST].filter(
      (rel) => !files.includes(rel) || hasTxMarker(rel)
    )
    expect(stale).toEqual([])
  })

  // Nenhum use case do repositório depende hoje da fresta do `.run(` genérico,
  // então a varredura contra os dados reais passaria mesmo com o marcador
  // frouxo. São estes casos sintéticos que provam o estreitamento.
  describe("prova sintética do marcador", () => {
    it("recusa `.run(` genérico como prova de transação", () => {
      expect(TX_MARKER.test("await this.ctx.run(store, () => fn())")).toBe(
        false
      )
      expect(TX_MARKER.test("await als.run(store, fn)")).toBe(false)
      expect(TX_MARKER.test("await engine.run(input)")).toBe(false)
    })

    it("recusa txManager.run/txm.run sem decorator", () => {
      expect(TX_MARKER.test("await this.txManager.run(() => fn())")).toBe(false)
      expect(TX_MARKER.test("await this.txm.run(() => fn())")).toBe(false)
    })

    it("aceita os marcadores que provam transação", () => {
      expect(TX_MARKER.test("  @Transactional()")).toBe(true)
      expect(TX_MARKER.test("  @ReadOnly()")).toBe(true)
    })

    it("aceita @NonTransactional com motivo e recusa a isenção muda", () => {
      expect(
        TX_MARKER.test('  @NonTransactional("io externo: stream do storage")')
      ).toBe(true)
      expect(TX_MARKER.test("  @NonTransactional()")).toBe(false)
      expect(TX_MARKER.test('  @NonTransactional("")')).toBe(false)
    })

    it("arquivo sem marcador nenhum segue reprovando", () => {
      expect(
        TX_MARKER.test("export class FooUseCase { async execute() {} }")
      ).toBe(false)
    })
  })
})
