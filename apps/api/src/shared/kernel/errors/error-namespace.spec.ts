import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import ts from "typescript"
import { describe, expect, it } from "vitest"

import {
  isProductionSource,
  listDirectories,
  readFiles,
} from "../../test/unit/source-survey"

const MODULES_DIR = join(__dirname, "..", "..", "..", "modules")

const TYPE_BASE_RE = /const TYPE_BASE = ["']([^"']+)["']/
const ERRORS_BASE = "https://errors.example.com"

type ModuleErrorsFile = { module: string; content: string }

function moduleErrorsFiles(): ModuleErrorsFile[] {
  return listDirectories(MODULES_DIR)
    .map((module) => ({
      module,
      path: join(MODULES_DIR, module, "domain", "errors.ts"),
    }))
    .filter(({ path }) => existsSync(path))
    .map(({ module, path }) => ({
      module,
      content: readFileSync(path, "utf8"),
    }))
}

function namespaceOffenderOf({
  module,
  content,
}: ModuleErrorsFile): string | null {
  const expected = `${ERRORS_BASE}/${module}`
  const actual = TYPE_BASE_RE.exec(content)?.[1] ?? "TYPE_BASE ausente"
  return actual === expected ? null : `${module}: ${actual}`
}

// 403 e 503 transversais (`forbidden`, pool saturado) moram no kernel com `type`
// sem namespace de módulo. Um módulo pode ter o SEU 403/503 (anti-escalada,
// saturação de hashing), mas com `type` no namespace do módulo: erro de módulo
// com status 403/503 e `type` fora dele é a redeclaração do transversal, sob
// qualquer nome de classe e em qualquer arquivo.
const SWEPT_STATUSES = new Set([403, 503])

type ModuleSource = { module: string; rel: string; content: string }

function moduleProductionSources(): ModuleSource[] {
  return listDirectories(MODULES_DIR).flatMap((module) =>
    readFiles(
      join(MODULES_DIR, module),
      (rel) =>
        isProductionSource(`/${rel}`) &&
        !rel.includes("__e2e__/") &&
        !rel.includes("__parity__/")
    ).map(({ rel, content }) => ({ module, rel: `${module}/${rel}`, content }))
  )
}

function isNamespacedType(initializer: ts.Expression | undefined): boolean {
  if (initializer === undefined || !ts.isTemplateExpression(initializer)) {
    return false
  }
  const [first] = initializer.templateSpans
  return (
    initializer.head.text === "" &&
    first !== undefined &&
    ts.isIdentifier(first.expression) &&
    first.expression.text === "TYPE_BASE" &&
    first.literal.text.startsWith("/")
  )
}

function transversalStatusOffenders({
  module,
  rel,
  content,
}: ModuleSource): string[] {
  const sourceFile = ts.createSourceFile(
    rel,
    content,
    ts.ScriptTarget.Latest,
    true
  )
  const namespaced =
    TYPE_BASE_RE.exec(content)?.[1] === `${ERRORS_BASE}/${module}`
  const offenders: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isClassDeclaration(node)) {
      const properties = node.members.filter(ts.isPropertyDeclaration)
      const valueOf = (name: string): ts.Expression | undefined =>
        properties.find(
          (property) =>
            ts.isIdentifier(property.name) && property.name.text === name
        )?.initializer
      const status = valueOf("status")
      if (
        status !== undefined &&
        ts.isNumericLiteral(status) &&
        SWEPT_STATUSES.has(Number(status.text)) &&
        !(namespaced && isNamespacedType(valueOf("type")))
      ) {
        const line =
          sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
            .line + 1
        offenders.push(
          `${rel}:${line} ${node.name?.text ?? "(anônima)"} status ${status.text} sem type em ${ERRORS_BASE}/${module}`
        )
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return offenders
}

describe("error-namespace — TYPE_BASE segue o nome do módulo e o 403 mora no kernel", () => {
  const files = moduleErrorsFiles()

  it("nenhum TYPE_BASE fora de https://errors.example.com/<módulo>", () => {
    const offenders = files
      .map(namespaceOffenderOf)
      .filter((offender): offender is string => offender !== null)
    expect(offenders).toEqual([])
  })

  it("reprova TYPE_BASE que não casa com a pasta do módulo", () => {
    expect(
      namespaceOffenderOf({
        module: "agenda",
        content: `const TYPE_BASE = "https://errors.example.com/booking"`,
      })
    ).toBe("agenda: https://errors.example.com/booking")
    expect(
      namespaceOffenderOf({
        module: "agenda",
        content: `const TYPE_BASE = "https://errors.example.com/agenda"`,
      })
    ).toBeNull()
    expect(
      namespaceOffenderOf({ module: "agenda", content: "export {}" })
    ).toBe("agenda: TYPE_BASE ausente")
  })

  it("nenhum módulo declara class ForbiddenError (o 403 tem casa única no kernel)", () => {
    const offenders = files
      .filter(({ content }) => content.includes("class ForbiddenError"))
      .map(({ module }) => module)
    expect(offenders).toEqual([])
  })

  it("a varredura acha o errors.ts de cada módulo instalado (sanidade)", () => {
    const installed = listDirectories(MODULES_DIR)
    expect(files.length > 0).toBe(installed.length > 0)
    expect(moduleProductionSources().length > 0).toBe(installed.length > 0)
  })

  it("todo erro 403/503 de módulo, em qualquer classe e arquivo, usa type no namespace do módulo", () => {
    const offenders = moduleProductionSources().flatMap(
      transversalStatusOffenders
    )
    expect(offenders).toEqual([])
  })

  describe("prova sintética da varredura de 403/503", () => {
    const sweep = (
      content: string,
      rel = "agenda/domain/errors.ts"
    ): string[] =>
      transversalStatusOffenders({ module: "agenda", rel, content })
    const header = `const TYPE_BASE = "${ERRORS_BASE}/agenda"\n`

    it("aceita 403 e 503 próprios do módulo com type em TYPE_BASE", () => {
      expect(
        sweep(
          header +
            "class A extends DomainError { readonly status = 403\n readonly type = `${TYPE_BASE}/grant` }\n" +
            "class B extends DomainError { readonly status = 503\n readonly type = `${TYPE_BASE}/saturated` }"
        )
      ).toEqual([])
    })

    it("reprova 403 com outro nome de classe que usa o type transversal", () => {
      expect(
        sweep(
          header +
            'class DeniedError extends DomainError { readonly status = 403\n readonly type = problemType("forbidden") }'
        )
      ).toEqual([
        "agenda/domain/errors.ts:2 DeniedError status 403 sem type em https://errors.example.com/agenda",
      ])
    })

    it("reprova 503 em outro arquivo do módulo, e sem TYPE_BASE no arquivo", () => {
      expect(
        sweep(
          "class Slow extends DomainError { readonly status = 503\n readonly type = `${TYPE_BASE}/slow` }",
          "agenda/infrastructure/slow.error.ts"
        )
      ).toEqual([
        "agenda/infrastructure/slow.error.ts:1 Slow status 503 sem type em https://errors.example.com/agenda",
      ])
    })

    it("ignora outros status e comentário que cita 403", () => {
      expect(
        sweep(
          header +
            "// readonly status = 403\nclass Nf extends DomainError { readonly status = 404\n readonly type = 'x' }"
        )
      ).toEqual([])
    })
  })
})
