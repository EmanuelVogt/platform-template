import { readdirSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"

import ts from "typescript"
import { describe, expect, it } from "vitest"

import { decoratorCalls, listFiles } from "../shared/test/unit/source-survey"

const MODULES_DIR = join(__dirname, "..", "modules")

// Exceções conscientes: use cases que legitimamente não abrem tx própria. Cada
// entrada do catálogo carrega as suas na própria cópia deste guard.
const ALLOWLIST = new Set<string>([])

// Use case = arquivo de `application/` chamado `use-case.ts` (o layout do
// handbook: `use-cases/<ação>/use-case.ts`) ou `<ação>.use-case.ts` (o que as
// entradas do catálogo entregam: `use-cases/<ação>/<ação>.use-case.ts`). As duas
// grafias entram — um glob só de uma delas varre zero arquivo no layout da outra
// e a suíte passa vazia.
function isUseCaseFile(rel: string): boolean {
  const name = basename(rel)
  return (
    rel.includes("/application/") &&
    !rel.endsWith(".spec.ts") &&
    (name === "use-case.ts" || name.endsWith(".use-case.ts"))
  )
}

function useCaseFiles(): string[] {
  return listFiles(MODULES_DIR, isUseCaseFile)
}

// O marcador é um DECORATOR de verdade, lido da AST — um `@Transactional()`
// numa linha de comentário ou numa string não prova transação. Não aceita
// `.run(` (nem `txManager.run(`): `ctx.run(`/`als.run(` não provam transação, e
// `txManager.run` num método sem decorator esconde a tx curta. Quem faz IO
// externo e abre tx explícita declara `@NonTransactional("motivo")`, a isenção
// que a entrada declara no próprio use case — o kernel não pode listar caminho
// de módulo na allowlist acima. Só vale com motivo literal não vazio:
// `@NonTransactional()` continua reprovando.
function hasTxMarker(source: string): boolean {
  return decoratorCalls(source).some(({ name, args }) => {
    if (name === "Transactional" || name === "ReadOnly") return true
    if (name !== "NonTransactional") return false
    const [reason] = args
    return (
      reason !== undefined &&
      ts.isStringLiteralLike(reason) &&
      reason.text.trim().length > 0
    )
  })
}

function hasTxMarkerAt(relPath: string): boolean {
  return hasTxMarker(readFileSync(join(MODULES_DIR, relPath), "utf8"))
}

function installedModules(): string[] {
  return readdirSync(MODULES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

describe("transactional-coverage — todo use case declara participação em tx", () => {
  const files = useCaseFiles()

  // No template kernel-only não há módulo e a varredura é legitimamente vazia;
  // com módulo instalado, zero use case achado é o glob quebrado (#65).
  it("a varredura acha use cases quando há módulo instalado (sanidade do glob)", () => {
    const withApplication = installedModules().filter(
      (module) =>
        listFiles(join(MODULES_DIR, module, "application"), () => true).length >
        0
    )
    expect(files.length > 0).toBe(withApplication.length > 0)
  })

  it("nenhum use case fora da allowlist sem @Transactional/@ReadOnly/@NonTransactional", () => {
    const offenders = files
      .filter((rel) => !ALLOWLIST.has(rel))
      .filter((rel) => !hasTxMarkerAt(rel))
    expect(offenders).toEqual([])
  })

  it("allowlist sem entrada morta (arquivo existe e segue sem marcador)", () => {
    const stale = [...ALLOWLIST].filter(
      (rel) => !files.includes(rel) || hasTxMarkerAt(rel)
    )
    expect(stale).toEqual([])
  })

  describe("o glob enxerga as duas grafias de use case", () => {
    it("aceita use-case.ts e <ação>.use-case.ts sob application/", () => {
      expect(isUseCaseFile("a/application/use-cases/x/use-case.ts")).toBe(true)
      expect(isUseCaseFile("a/application/use-cases/x/x.use-case.ts")).toBe(
        true
      )
    })

    it("recusa spec, arquivo fora de application/ e nome parecido", () => {
      expect(
        isUseCaseFile("a/application/use-cases/x/x.use-case.spec.ts")
      ).toBe(false)
      expect(isUseCaseFile("a/infrastructure/x.use-case.ts")).toBe(false)
      expect(isUseCaseFile("a/application/use-cases/x/types.ts")).toBe(false)
      expect(isUseCaseFile("a/application/my-use-case.ts")).toBe(false)
    })
  })

  // Nenhum use case do repositório depende hoje da fresta do `.run(` genérico,
  // então a varredura contra os dados reais passaria mesmo com o marcador
  // frouxo. São estes casos sintéticos que provam o estreitamento.
  describe("prova sintética do marcador", () => {
    const withDecorator = (decorator: string): string =>
      `export class FooUseCase {\n  ${decorator}\n  async execute() {}\n}\n`

    it("recusa `.run(` genérico como prova de transação", () => {
      expect(hasTxMarker("await this.ctx.run(store, () => fn())")).toBe(false)
      expect(hasTxMarker("await als.run(store, fn)")).toBe(false)
      expect(hasTxMarker("await engine.run(input)")).toBe(false)
    })

    it("recusa txManager.run/txm.run sem decorator", () => {
      expect(hasTxMarker("await this.txManager.run(() => fn())")).toBe(false)
      expect(hasTxMarker("await this.txm.run(() => fn())")).toBe(false)
    })

    it("aceita os marcadores que provam transação", () => {
      expect(hasTxMarker(withDecorator("@Transactional()"))).toBe(true)
      expect(hasTxMarker(withDecorator("@ReadOnly()"))).toBe(true)
    })

    it("aceita o decorator na mesma linha do método", () => {
      expect(
        hasTxMarker("export class A { @Transactional() async execute() {} }")
      ).toBe(true)
    })

    it("recusa o marcador que só aparece em comentário ou string", () => {
      expect(
        hasTxMarker(
          `// @Transactional()\n/* @ReadOnly() */\nconst s = "@Transactional("\nexport class A { async execute() {} }`
        )
      ).toBe(false)
    })

    it("aceita @NonTransactional com motivo e recusa a isenção muda", () => {
      expect(
        hasTxMarker(
          withDecorator('@NonTransactional("io externo: stream do storage")')
        )
      ).toBe(true)
      expect(hasTxMarker(withDecorator("@NonTransactional()"))).toBe(false)
      expect(hasTxMarker(withDecorator('@NonTransactional("")'))).toBe(false)
      expect(hasTxMarker(withDecorator('@NonTransactional("  ")'))).toBe(false)
    })

    it("arquivo sem marcador nenhum segue reprovando", () => {
      expect(
        hasTxMarker("export class FooUseCase { async execute() {} }")
      ).toBe(false)
    })
  })
})
