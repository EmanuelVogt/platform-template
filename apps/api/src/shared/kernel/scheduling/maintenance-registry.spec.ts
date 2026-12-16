import { readdirSync, readFileSync } from "node:fs"
import { join, posix, sep } from "node:path"

import { Cron } from "@nestjs/schedule"
import ts from "typescript"
import { describe, expect, it, vi } from "vitest"

import { decoratorCalls } from "../../test/unit/source-survey"

import { MaintenanceJob } from "./maintenance-job.decorator"
import {
  KERNEL_MAINTENANCE_JOBS,
  MaintenanceRegistry,
  maintenanceRegistry,
  registerMaintenanceJob,
} from "./maintenance-registry"

import type { MaintenanceJobEntry } from "./maintenance-registry"

vi.mock("@nestjs/schedule", () => ({
  Cron: vi.fn(() => (): void => undefined),
}))

const KERNEL_JOB_NAMES: readonly string[] = KERNEL_MAINTENANCE_JOBS.map(
  (job) => job.name
)

describe("MaintenanceRegistry", () => {
  it("aceita jobs de nome e lockId distintos e devolve o spec registrado", () => {
    const registry = new MaintenanceRegistry()

    registry.register({ name: "alfa.purge", cron: "0 3 * * *", lockId: 41 })
    registry.register({
      name: "beta.purge",
      cron: "0 4 * * *",
      lockId: 42,
      atomic: true,
    })

    expect(registry.names()).toEqual(["alfa.purge", "beta.purge"])
    expect(registry.require("beta.purge")).toEqual({
      cron: "0 4 * * *",
      lockId: 42,
      atomic: true,
    })
  })

  it("nome duplicado lança e preserva o primeiro registro", () => {
    const registry = new MaintenanceRegistry()
    registry.register({ name: "alfa.purge", cron: "0 3 * * *", lockId: 41 })

    expect(() => {
      registry.register({ name: "alfa.purge", cron: "0 9 * * *", lockId: 42 })
    }).toThrow('Job de manutenção "alfa.purge" já registrado.')
    expect(registry.require("alfa.purge").cron).toBe("0 3 * * *")
  })

  it("lockId em colisão lança nomeando o dono e não registra o intruso", () => {
    const registry = new MaintenanceRegistry()
    registry.register({ name: "alfa.purge", cron: "0 3 * * *", lockId: 41 })

    expect(() => {
      registry.register({ name: "beta.purge", cron: "0 4 * * *", lockId: 41 })
    }).toThrow(
      'Job de manutenção "beta.purge" usa o lockId 41, já registrado por "alfa.purge".'
    )
    expect(registry.has("beta.purge")).toBe(false)
    expect(registry.names()).toEqual(["alfa.purge"])
  })

  it("lookup de nome não registrado lança", () => {
    expect(() => new MaintenanceRegistry().require("fantasma.purge")).toThrow(
      'Job de manutenção "fantasma.purge" não registrado'
    )
  })
})

describe("jobs do próprio kernel", () => {
  it("entram pelo mesmo registro, com cron e lockId preservados", () => {
    expect(maintenanceRegistry.require("outbox.purge")).toEqual({
      cron: "0 3 * * *",
      lockId: 1,
    })
    expect(maintenanceRegistry.require("idempotency.purge")).toEqual({
      cron: "15 3 * * *",
      lockId: 2,
    })
    expect(maintenanceRegistry.require("outbox-dead.purge")).toEqual({
      cron: "45 3 * * *",
      lockId: 6,
    })
    expect(maintenanceRegistry.require("processed-events.purge")).toEqual({
      cron: "0 4 * * *",
      lockId: 9,
    })
  })

  // Colisão de lockId silencia um job para sempre: o advisory lock fica com
  // quem pegar primeiro e o outro nunca roda.
  it("nenhum lockId repetido entre os jobs registrados no processo", () => {
    const byLock = new Map<number, string[]>()
    for (const { name, lockId } of maintenanceRegistry.entries()) {
      byLock.set(lockId, [...(byLock.get(lockId) ?? []), name])
    }
    const offenders = [...byLock.entries()]
      .filter(([, names]) => names.length > 1)
      .map(([lockId, names]) => `${String(lockId)}: ${names.sort().join(", ")}`)

    expect(offenders).toEqual([])
  })
})

describe("@MaintenanceJob", () => {
  it("job sem fuso não declara timeZone nas opções do Cron", () => {
    vi.mocked(Cron).mockClear()

    class Subject {
      @MaintenanceJob("outbox.purge")
      async run(): Promise<void> {
        await Promise.resolve()
      }
    }

    void Subject
    expect(Cron).toHaveBeenCalledWith("0 3 * * *", { name: "outbox.purge" })
    const options = vi.mocked(Cron).mock.calls[0]?.[1]
    expect(options).toBeDefined()
    expect(options).not.toHaveProperty("timeZone")
  })

  it("job com fuso repassa timeZone nas opções do Cron", () => {
    vi.mocked(Cron).mockClear()
    // Nenhum job do kernel declara fuso; a entrada sintética exercita o ramo
    // sem carimbar um fuso arbitrário num job real.
    registerMaintenanceJob({
      name: "timed-probe",
      cron: "0 6 * * *",
      lockId: 98,
      timeZone: "America/Sao_Paulo",
    })

    class Subject {
      @MaintenanceJob("timed-probe")
      async run(): Promise<void> {
        await Promise.resolve()
      }
    }

    void Subject
    expect(Cron).toHaveBeenCalledWith("0 6 * * *", {
      name: "timed-probe",
      timeZone: "America/Sao_Paulo",
    })
  })

  it("aceita nome novo registrado fora do kernel, sem união fechada", () => {
    vi.mocked(Cron).mockClear()
    registerMaintenanceJob({
      name: "entrada-exemplo.purge",
      cron: "30 2 * * *",
      lockId: 97,
    })

    class Subject {
      @MaintenanceJob("entrada-exemplo.purge")
      async run(): Promise<void> {
        await Promise.resolve()
      }
    }

    void Subject
    expect(Cron).toHaveBeenCalledWith("30 2 * * *", {
      name: "entrada-exemplo.purge",
    })
  })

  it("nome não registrado lança na definição da classe", () => {
    expect(() => MaintenanceJob("nao-registrado.purge")).toThrow(
      'Job de manutenção "nao-registrado.purge" não registrado'
    )
  })
})

const SRC_DIR = join(__dirname, "..", "..", "..")
const JOB_NAME =
  /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const OUTSIDE_TX_MARKER = "outsideTransaction("
const DECORATOR_NAME = "MaintenanceJob"

type JobBodyIndex = ReadonlyMap<string, readonly string[]>

type SourceMap = ReadonlyMap<string, string>

function sourceFiles(): string[] {
  return readdirSync(SRC_DIR, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.split(sep).join("/"))
    .filter((entry) => entry.endsWith(".ts") && !entry.endsWith("spec.ts"))
}

function readSourceMap(): SourceMap {
  return new Map(
    sourceFiles().map((rel) => [rel, readFileSync(join(SRC_DIR, rel), "utf8")])
  )
}

function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression
  while (
    ts.isAsExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression
  }
  return current
}

type Located = { expression: ts.Expression; file: string }

// Nome de job pode ser literal ou constante (`const PURGE = "x.purge"`, a mesma
// constante exportada de outro arquivo, `JOBS.purge`): o índice que só lê
// literal esconde o job de toda checagem que parte dele. O que não resolve
// vira ofensa em vez de sumir.
class JobNameResolver {
  private readonly parsed = new Map<string, ts.SourceFile>()

  constructor(private readonly sources: SourceMap) {}

  private parse(file: string): ts.SourceFile | null {
    const cached = this.parsed.get(file)
    if (cached) return cached
    const source = this.sources.get(file)
    if (source === undefined) return null
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true
    )
    this.parsed.set(file, sourceFile)
    return sourceFile
  }

  private importedFile(from: string, specifier: string): string | null {
    if (!specifier.startsWith(".")) return null
    const base = posix
      .join(posix.dirname(from), specifier)
      .replace(/\.[cm]?js$/, "")
    return (
      [`${base}.ts`, `${base}/index.ts`].find((candidate) =>
        this.sources.has(candidate)
      ) ?? null
    )
  }

  private lookupConst(
    file: string,
    name: string,
    depth: number
  ): Located | null {
    const sourceFile = this.parse(file)
    if (sourceFile === null || depth > 8) return null
    for (const statement of sourceFile.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (
            ts.isIdentifier(declaration.name) &&
            declaration.name.text === name &&
            declaration.initializer
          ) {
            return { expression: declaration.initializer, file }
          }
        }
      }
      if (
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteralLike(statement.moduleSpecifier) &&
        statement.importClause?.namedBindings &&
        ts.isNamedImports(statement.importClause.namedBindings)
      ) {
        for (const element of statement.importClause.namedBindings.elements) {
          if (element.name.text !== name) continue
          const target = this.importedFile(file, statement.moduleSpecifier.text)
          if (target === null) return null
          return this.lookupConst(
            target,
            (element.propertyName ?? element.name).text,
            depth + 1
          )
        }
      }
    }
    return null
  }

  resolve(expression: ts.Expression, file: string, depth = 0): string | null {
    if (depth > 8) return null
    const node = unwrap(expression)
    if (ts.isStringLiteralLike(node)) return node.text
    if (ts.isIdentifier(node)) {
      const found = this.lookupConst(file, node.text, 0)
      return found
        ? this.resolve(found.expression, found.file, depth + 1)
        : null
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression)
    ) {
      const found = this.lookupConst(file, node.expression.text, 0)
      if (!found) return null
      const object = unwrap(found.expression)
      if (!ts.isObjectLiteralExpression(object)) return null
      for (const property of object.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          (ts.isIdentifier(property.name) ||
            ts.isStringLiteralLike(property.name)) &&
          property.name.text === node.name.text
        ) {
          return this.resolve(property.initializer, found.file, depth + 1)
        }
      }
    }
    return null
  }
}

type JobScan = { index: JobBodyIndex; unresolved: string[] }

function indexJobBodyFiles(sources: SourceMap): JobScan {
  const resolver = new JobNameResolver(sources)
  const index = new Map<string, string[]>()
  const unresolved: string[] = []
  for (const [rel, source] of sources) {
    for (const call of decoratorCalls(source)) {
      if (call.name !== DECORATOR_NAME) continue
      const [argument] = call.args
      const name = argument ? resolver.resolve(argument, rel) : null
      if (name === null) {
        unresolved.push(`${rel}:${call.line}`)
        continue
      }
      index.set(name, [...(index.get(name) ?? []), rel])
    }
  }
  return { index, unresolved }
}

function atomicJobsUsingOutsideTransaction(
  entries: readonly MaintenanceJobEntry[],
  bodyFiles: JobBodyIndex,
  readSource: (file: string) => string
): string[] {
  return entries
    .filter((entry) => entry.atomic === true)
    .flatMap(({ name }) =>
      (bodyFiles.get(name) ?? []).map((file) => ({ name, file }))
    )
    .filter(({ file }) => readSource(file).includes(OUTSIDE_TX_MARKER))
    .map(({ name, file }) => `${name} → ${file}`)
}

// `atomic: true` põe o corpo dentro de uma transação do pool de aplicação, e
// `outsideTransaction()` lança se houver transação ativa — a combinação quebra
// em todo disparo. Nenhum job é atômico hoje, então a trava real não tem o que
// reprovar: quem prova que ela funciona são os casos sintéticos abaixo.
describe("job atômico não referencia a porta fora-de-tx", () => {
  const sources = readSourceMap()
  const { index: bodyFiles, unresolved } = indexJobBodyFiles(sources)

  it("todo @MaintenanceJob tem o nome resolvido (literal ou constante)", () => {
    expect(unresolved).toEqual([])
  })

  it("varredura resolve exatamente um arquivo de corpo por job do kernel", () => {
    expect(sources.size).toBeGreaterThan(0)

    const unresolved = KERNEL_JOB_NAMES.filter(
      (name) => (bodyFiles.get(name) ?? []).length !== 1
    )
    expect(unresolved).toEqual([])
  })

  // As entradas do catálogo instaladas trazem os seus jobs para dentro de
  // `apps/api/src`: o kernel é subconjunto da varredura, nunca o conjunto todo.
  // O que continua valendo com qualquer número de entradas é que dois corpos
  // nunca dividem um nome — o segundo silencia o primeiro no agendador.
  it("nenhum nome de job com mais de um corpo", () => {
    const duplicated = [...bodyFiles.entries()]
      .filter(([, files]) => files.length !== 1)
      .map(([name, files]) => `${name} → ${[...files].sort().join(", ")}`)
    expect(duplicated.sort()).toEqual([])
  })

  it("todo nome decorado segue <escopo>.<ação> em kebab-case", () => {
    const malformed = [...bodyFiles.keys()].filter(
      (name) => !JOB_NAME.test(name)
    )
    expect(malformed.sort()).toEqual([])
  })

  it("reprova nome fora do padrão e aceita escopo composto", () => {
    expect(JOB_NAME.test("outbox.purge")).toBe(true)
    expect(JOB_NAME.test("attachment-pending.purge")).toBe(true)
    expect(JOB_NAME.test("OutboxPurge")).toBe(false)
    expect(JOB_NAME.test("outbox")).toBe(false)
    expect(JOB_NAME.test("outbox.purge.now")).toBe(false)
    expect(JOB_NAME.test("outbox_pending.purge")).toBe(false)
  })

  it("nenhum job atômico do kernel referencia outsideTransaction", () => {
    const offenders = atomicJobsUsingOutsideTransaction(
      KERNEL_MAINTENANCE_JOBS,
      bodyFiles,
      (file) => sources.get(file) ?? ""
    )
    expect(offenders).toEqual([])
  })

  describe("prova sintética do índice de jobs", () => {
    const scan = (files: Record<string, string>): JobScan =>
      indexJobBodyFiles(new Map(Object.entries(files)))

    it("indexa nome literal na mesma linha de outro decorator", () => {
      const { index } = scan({
        "a.job.ts": `class A { @Other() @MaintenanceJob("a.purge") async run() {} }`,
      })
      expect(index.get("a.purge")).toEqual(["a.job.ts"])
    })

    it("indexa nome dado por constante local, `as const` e objeto", () => {
      const { index, unresolved } = scan({
        "a.job.ts": [
          `const PURGE = "a.purge" as const`,
          `const JOBS = { sweep: "a.sweep" } as const`,
          `class A {`,
          `  @MaintenanceJob(PURGE) async run() {}`,
          `  @MaintenanceJob(JOBS.sweep) async sweep() {}`,
          `}`,
        ].join("\n"),
      })
      expect(unresolved).toEqual([])
      expect([...index.keys()].sort()).toEqual(["a.purge", "a.sweep"])
    })

    it("segue constante importada, com alias e `.js` no specifier", () => {
      const { index, unresolved } = scan({
        "jobs/names.ts": `export const PURGE_JOB = "b.purge"`,
        "jobs/b.job.ts": [
          `import { PURGE_JOB as NAME } from "./names.js"`,
          `class B { @MaintenanceJob(NAME) async run() {} }`,
        ].join("\n"),
      })
      expect(unresolved).toEqual([])
      expect(index.get("b.purge")).toEqual(["jobs/b.job.ts"])
    })

    it("nome que não resolve (variável dinâmica, função) vai para unresolved", () => {
      const { index, unresolved } = scan({
        "c.job.ts": [
          `const name = compute()`,
          `class C {`,
          `  @MaintenanceJob(name) async run() {}`,
          `  @MaintenanceJob(build("x")) async other() {}`,
          `}`,
        ].join("\n"),
      })
      expect(index.size).toBe(0)
      expect(unresolved).toEqual(["c.job.ts:3", "c.job.ts:4"])
    })

    it("o job com nome em constante entra na checagem de atomic + outsideTransaction", () => {
      const files = {
        "d.job.ts": [
          `const NAME = "d.purge"`,
          `class D { @MaintenanceJob(NAME) async run() { this.tx.outsideTransaction() } }`,
        ].join("\n"),
      }
      const { index } = scan(files)
      expect(
        atomicJobsUsingOutsideTransaction(
          [{ name: "d.purge", cron: "0 3 * * *", lockId: 99, atomic: true }],
          index,
          (file) => files[file as keyof typeof files]
        )
      ).toEqual(["d.purge → d.job.ts"])
    })

    it("comentário que cita o decorator não indexa nada", () => {
      const { index } = scan({
        "e.ts": `// @MaintenanceJob("e.purge")\nexport {}`,
      })
      expect(index.size).toBe(0)
    })
  })

  describe("prova sintética da trava", () => {
    const FILE = "modules/exemplo/application/jobs/exemplo-purge.job.ts"
    const bodyOf = new Map([["exemplo.purge", [FILE]]])
    const withPort = (): string =>
      "await this.txManager.outsideTransaction().delete(exemplos)"
    const withoutPort = (): string => "await this.repository.purge(limite)"

    it("job atômico com outsideTransaction reprova nomeando job e arquivo", () => {
      const offenders = atomicJobsUsingOutsideTransaction(
        [
          {
            name: "exemplo.purge",
            cron: "0 3 * * *",
            lockId: 99,
            atomic: true,
          },
        ],
        bodyOf,
        withPort
      )
      expect(offenders).toHaveLength(1)
      expect(offenders[0]).toContain("exemplo.purge")
      expect(offenders[0]).toContain(FILE)
    })

    it("mesmo arquivo passa quando o job não é atômico", () => {
      const offenders = atomicJobsUsingOutsideTransaction(
        [{ name: "exemplo.purge", cron: "0 3 * * *", lockId: 99 }],
        bodyOf,
        withPort
      )
      expect(offenders).toEqual([])
    })

    it("job atômico passa quando o arquivo não referencia a porta", () => {
      const offenders = atomicJobsUsingOutsideTransaction(
        [
          {
            name: "exemplo.purge",
            cron: "0 3 * * *",
            lockId: 99,
            atomic: true,
          },
        ],
        bodyOf,
        withoutPort
      )
      expect(offenders).toEqual([])
    })
  })
})
