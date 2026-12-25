import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"

import { describe, expect, it } from "vitest"

import {
  methodCallLines,
  parseImports,
} from "../shared/test/unit/source-survey"

import type { ImportStatement } from "../shared/test/unit/source-survey"

const MODULES_DIR = __dirname
const SRC_DIR = resolve(MODULES_DIR, "..")
const SHARED_DIR = resolve(SRC_DIR, "shared")
const KERNEL_PREFIX = resolve(SRC_DIR, "shared", "kernel") + sep
const DATABASE_DIR = resolve(SRC_DIR, "shared", "infra", "database")

const ROOT_CONNECTION = resolve(DATABASE_DIR, "drizzle.provider.ts")
// Toda a pasta `shared/infra/database/` é privada do kernel: o pool, a config
// de conexão e os clients dedicados abrem conexão fora do escopo transacional.
// Só o TIPO `DrizzleExecutor` sai dela.
const DATABASE_TEXT = /(?:^|\/)shared\/infra\/database\//
const EXECUTOR_TYPE = "DrizzleExecutor"
// Pacotes que abrem conexão por conta própria: nenhum arquivo de módulo os
// importa como valor (o `import type { Pool }` não cria aresta em runtime).
const CONNECTION_PACKAGES = new Set(["pg", "drizzle-orm/node-postgres"])

const LAYERS = new Set(["api", "application", "domain", "infrastructure"])
// Pastas de script (CLI fora do grafo do Nest): rodam com conexão própria e
// leem `db/schema`; só a regra cross-module vale para elas.
const SCRIPT_DIRS = new Set(["seeds"])

// O domínio é puro: só `node:*` e pacotes desta lista, nada de Nest, Zod nem
// driver de banco.
const DOMAIN_PACKAGE_ALLOWLIST = new Set<string>(["ulid"])

// Travessias cross-module autorizadas, par a par, com o motivo. Entrar nesta
// lista é decisão de design, nunca conserto de teste vermelho.
//
// `professional/infrastructure/tables/** -> identity/infrastructure/tables/user.table`:
// FK FÍSICA de schema, e só ela. A entrada `professional` é o recorte do próprio
// agregado do identity (AD-035), não uma vizinha: as tabelas dela existem 1:1
// com `identity.users` e `.references(() => users.id)` é o que impede linha
// órfã no banco — attachment/notification, que são vizinhas de verdade, guardam
// id lógico sem FK. O par é nomeado arquivo a arquivo de propósito: nenhuma
// LEITURA da entrada entra aqui, e as três que existiam
// (`professional-query.helpers.ts`, os dois repositories) passaram a ler pela
// `UserDirectoryFacade` — é exatamente o que AD-035 existe para tirar.
const CROSS_MODULE_ALLOWLIST = new Set<string>([
  "professional/infrastructure/tables/professional-profile.table.ts -> identity/infrastructure/tables/user.table.ts",
  "professional/infrastructure/tables/user-professional-area.table.ts -> identity/infrastructure/tables/user.table.ts",
  "professional/infrastructure/tables/user-professional-schedule-config.table.ts -> identity/infrastructure/tables/user.table.ts",
  "professional/infrastructure/tables/user-professional-service.table.ts -> identity/infrastructure/tables/user.table.ts",
  "professional/infrastructure/tables/user-scheduling-area.table.ts -> identity/infrastructure/tables/user.table.ts",
])

// Exceções same-module, com o motivo.
//
// `identity/api/middleware/auth.middleware.ts -> identity/domain/entities/session.entity.ts`:
// o middleware tipa o retorno de `findSession` com a entidade `Session` (só como
// tipo, para ler `expiresAt`/`lastSeenAt`). O handbook veda api → entities; a
// saída é a porta devolver uma view e o middleware ler a view — mudança dentro
// da entrada `identity`, fora do escopo desta guarda. Até lá o par é nomeado.
const SAME_MODULE_ALLOWLIST = new Set<string>([
  "identity/api/middleware/auth.middleware.ts -> identity/domain/entities/session.entity.ts",
])

// Módulo do kernel que uma entrada pode importar, por ser opt-in: o
// `RateLimitModule` (@Global) NÃO é registrado pelo SharedKernelModule porque a
// ordem do guard de rate-limit em relação ao CSRF é decisão de quem expõe as
// rotas (docblock do próprio módulo). Só o `<módulo>.module.ts` da raiz o
// importa. Qualquer outro módulo do kernel continua proibido: providers do
// kernel chegam pelo container.
const KERNEL_MODULE_ALLOWLIST = new Set<string>([
  "shared/kernel/rate-limit/rate-limit.module.ts",
])

type Edge = {
  importer: string
  target: string
  importerModule: string
  importerLayer: string
}

function toPosix(path: string): string {
  return path.split(sep).join("/")
}

// Pastas testing/ na árvore de produção guardam dublê/harness consumido só
// por spec (fakes, fixtures) — regra de camada governa código de runtime, não
// suporte de teste. Que produção não as importe é a regra do build (abaixo).
function isProductionFile(entry: string): boolean {
  return (
    entry.endsWith(".ts") &&
    !entry.endsWith(".spec.ts") &&
    !entry.endsWith(".int-spec.ts") &&
    !entry.endsWith(".e2e-spec.ts") &&
    !entry.includes("/testing/") &&
    !entry.includes("/__e2e__/") &&
    !entry.includes("/__parity__/")
  )
}

// `./a.js` no fonte é `./a.ts` no disco (NodeNext) — o `.js` não pode fazer a
// aresta sumir.
function resolveTarget(importerAbs: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null
  const base = resolve(dirname(importerAbs), specifier)
  const stripped = base.replace(/\.[cm]?jsx?$/, "")
  const candidates = [
    `${stripped}.ts`,
    `${stripped}.tsx`,
    resolve(base, "index.ts"),
    resolve(base, "index.tsx"),
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (found) return found
  // Ativo que não é TypeScript (json, hbs): existe, não é aresta de camada.
  return existsSync(base) && statSync(base).isFile() ? base : null
}

type Binding = {
  name: string
  typeOnly: boolean
}

function bindingsIn(clause: string): Binding[] {
  const trimmed = clause.trim()
  const typeOnlyStatement = /^type\b/.test(trimmed)
  const body = (typeOnlyStatement ? trimmed.slice("type".length) : trimmed)
    .replace(/[{}]/g, ",")
    .split(",")
  return body
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => ({
      name:
        part
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)[0]
          ?.trim() ?? "",
      typeOnly: typeOnlyStatement || /^type\s/.test(part),
    }))
}

function pointsToDatabase(importerAbs: string, specifier: string): boolean {
  const target = resolveTarget(importerAbs, specifier)
  return (
    (target !== null && toPosix(target).startsWith(toPosix(DATABASE_DIR))) ||
    DATABASE_TEXT.test(specifier)
  )
}

function pointsToRootConnection(
  importerAbs: string,
  specifier: string
): boolean {
  return (
    resolveTarget(importerAbs, specifier) === ROOT_CONNECTION ||
    /(?:^|\/)shared\/infra\/database\/drizzle\.provider(?:\.[jt]s)?$/.test(
      specifier
    )
  )
}

// Só `DrizzleExecutor` type-only escapa: é o tipo que `getExecutor()` devolve e
// o `import type` some na compilação. Qualquer outro binding de
// `shared/infra/database/**` (DRIZZLE, PG_POOL, ApplicationPool, a config de
// conexão…) cria aresta de runtime para quem abre o pool — a causa do
// deadlock. Sem allowlist: nenhum módulo tem motivo para a conexão raiz.
function rootConnectionOffenses(
  rel: string,
  importerAbs: string,
  source: string
): string[] {
  const offenses: string[] = []
  for (const statement of parseImports(source)) {
    if (!pointsToDatabase(importerAbs, statement.specifier)) continue
    const refused = bindingsIn(statement.clause).filter(
      (binding) =>
        !(
          binding.typeOnly &&
          binding.name === EXECUTOR_TYPE &&
          pointsToRootConnection(importerAbs, statement.specifier)
        )
    )
    const bare = statement.clause.trim() === ""
    if (refused.length === 0 && !bare) continue
    offenses.push(
      `módulo importa a conexão raiz: ${rel}:${statement.line} — ${
        bare
          ? "(sem binding)"
          : refused.map((binding) => binding.name).join(", ")
      }`
    )
  }
  return offenses
}

// `pg` e `drizzle-orm/node-postgres` como valor abrem uma conexão fora do
// `TransactionManager`; `import type` não.
function connectionPackageOffenses(rel: string, source: string): string[] {
  return parseImports(source)
    .filter((statement) => CONNECTION_PACKAGES.has(statement.specifier))
    .filter(
      (statement) =>
        statement.clause.trim() === "" ||
        bindingsIn(statement.clause).some((binding) => !binding.typeOnly)
    )
    .map(
      (statement) =>
        `módulo importa driver de conexão como valor: ${rel}:${statement.line} — ${statement.specifier}`
    )
}

// `db.transaction(` num módulo abre a transação fora do escopo do
// `TransactionManager`: a escrita vai por outra conexão em autocommit e
// sobrevive ao rollback. O tipo `DrizzleExecutor` já não o expõe; esta varredura
// pega o `as`/`any` que o devolveria.
function transactionCallOffenses(rel: string, source: string): string[] {
  return methodCallLines(source, "transaction").map(
    (line) =>
      `módulo chama .transaction( fora do TransactionManager: ${rel}:${line}`
  )
}

function layerOf(relPath: string): string {
  const parts = relPath.split("/")
  const segment = parts[1] ?? ""
  if (LAYERS.has(segment)) return segment
  if (parts.length > 2 && SCRIPT_DIRS.has(segment)) return "script"
  return "root"
}

// Arquivo de produção só mora numa das quatro camadas, numa pasta de script ou
// é o par `<módulo>.module.ts` / `<módulo>.config.ts` na raiz do módulo — fora
// disso a camada vira "root" e a tabela do handbook deixa de valer para ele.
function layoutOffense(rel: string): string | null {
  const parts = rel.split("/")
  const module = parts[0] ?? ""
  if (parts.length === 2) {
    const name = parts[1]
    return name === `${module}.module.ts` || name === `${module}.config.ts`
      ? null
      : `arquivo de produção fora das camadas: ${rel}`
  }
  return layerOf(rel) === "root"
    ? `arquivo de produção fora das camadas: ${rel}`
    : null
}

// `<módulo>.module.ts` compõe o módulo, não reexporta internos: um `export …
// from` ali abriria uma porta pública que a tabela não conhece.
function moduleReexportOffenses(rel: string, source: string): string[] {
  if (!rel.endsWith(".module.ts")) return []
  return parseImports(source)
    .filter((statement) => statement.reexport)
    .map(
      (statement) =>
        `module reexporta interno: ${rel}:${statement.line} — ${statement.specifier}`
    )
}

// `src/…` como specifier é um atalho de path que escapa da resolução relativa
// que a guarda lê.
function aliasOffenses(rel: string, source: string): string[] {
  return parseImports(source)
    .filter((statement) => statement.specifier.startsWith("src/"))
    .map(
      (statement) =>
        `module usa alias src/ em vez de caminho relativo: ${rel}:${statement.line} — ${statement.specifier}`
    )
}

function domainPackageOffenses(rel: string, source: string): string[] {
  if (layerOf(rel) !== "domain") return []
  return parseImports(source)
    .filter(
      (statement) =>
        !statement.specifier.startsWith(".") &&
        !statement.specifier.startsWith("node:") &&
        !DOMAIN_PACKAGE_ALLOWLIST.has(statement.specifier)
    )
    .map(
      (statement) =>
        `domain importa pacote fora da allowlist: ${rel}:${statement.line} — ${statement.specifier}`
    )
}

function productionFilesIn(dir: string): string[] {
  return readdirSync(dir, {
    recursive: true,
    encoding: "utf8",
  })
    .map(toPosix)
    .filter(isProductionFile)
}

function productionFiles(): string[] {
  return productionFilesIn(MODULES_DIR)
}

type ImportScan = {
  edges: Edge[]
  unresolved: string[]
}

// Cada import relativo tem de resolver: um alvo que some da varredura deixa a
// aresta sem regra, então "não achei" reprova em vez de passar calado.
function scanImports(rels: readonly string[]): ImportScan {
  const edges: Edge[] = []
  const unresolved: string[] = []
  for (const rel of rels) {
    const abs = resolve(MODULES_DIR, rel)
    const source = readFileSync(abs, "utf8")
    for (const statement of parseImports(source)) {
      if (!statement.specifier.startsWith(".")) continue
      const target = resolveTarget(abs, statement.specifier)
      if (!target) {
        unresolved.push(
          `import relativo não resolvido: ${rel}:${statement.line} -> ${statement.specifier}`
        )
        continue
      }
      edges.push({
        importer: rel,
        target: toPosix(target),
        importerModule: rel.split("/")[0] ?? "",
        importerLayer: layerOf(rel),
      })
    }
  }
  return { edges, unresolved }
}

function collectEdges(): Edge[] {
  return scanImports(productionFiles()).edges
}

// api/ conhece as portas (tipos e tokens), os erros e os tipos/constantes de
// domínio — nunca as entidades.
const API_DOMAIN_ENTITY = "/domain/entities/"

function isAllowedKernelModule(edge: Edge, targetAbs: string): boolean {
  const targetRel = toPosix(relative(SRC_DIR, targetAbs))
  return (
    KERNEL_MODULE_ALLOWLIST.has(targetRel) &&
    edge.importer === `${edge.importerModule}/${edge.importerModule}.module.ts`
  )
}

function violationOf(edge: Edge): string | null {
  const targetAbs = edge.target
  const modulesPrefix = toPosix(MODULES_DIR) + "/"
  const inModules = targetAbs.startsWith(modulesPrefix)
  const pair = inModules
    ? `${edge.importer} -> ${targetAbs.slice(modulesPrefix.length)}`
    : `${edge.importer} -> ${toPosix(relative(SRC_DIR, targetAbs))}`
  const isKernelModuleFile =
    !inModules &&
    targetAbs.startsWith(toPosix(SHARED_DIR) + "/") &&
    targetAbs.endsWith(".module.ts")

  if (edge.importerLayer === "domain") {
    if (SAME_MODULE_ALLOWLIST.has(pair)) return null
    const sameDomain =
      inModules && pair.includes(` -> ${edge.importerModule}/domain/`)
    const kernel =
      !inModules &&
      targetAbs.startsWith(toPosix(KERNEL_PREFIX)) &&
      !isKernelModuleFile
    if (sameDomain || kernel) return null
    return isKernelModuleFile
      ? `módulo importa um módulo do kernel: ${pair}`
      : `domain importa fora de domain/kernel: ${pair}`
  }

  if (!inModules) {
    if (edge.importerLayer === "script") return null
    if (!targetAbs.startsWith(toPosix(SHARED_DIR) + "/")) {
      return `módulo importa fora de shared/: ${pair}`
    }
    if (isKernelModuleFile && !isAllowedKernelModule(edge, targetAbs)) {
      return `módulo importa um módulo do kernel: ${pair}`
    }
    return null
  }

  const targetRel = targetAbs.slice(modulesPrefix.length)
  const targetModule = targetRel.split("/")[0] ?? ""

  if (targetModule === edge.importerModule) {
    if (SAME_MODULE_ALLOWLIST.has(pair)) return null
    const targetLayer = layerOf(targetRel)
    if (
      edge.importerLayer === "application" &&
      targetLayer === "infrastructure" &&
      !targetRel.includes("/infrastructure/events/")
    ) {
      return `application → infrastructure: ${pair}`
    }
    if (
      edge.importerLayer === "infrastructure" &&
      (targetLayer === "application" || targetLayer === "api")
    ) {
      return `infrastructure → ${targetLayer}: ${pair}`
    }
    if (edge.importerLayer === "api" && targetLayer === "infrastructure") {
      return `api → infrastructure: ${pair}`
    }
    if (
      edge.importerLayer === "api" &&
      targetLayer === "domain" &&
      `/${targetRel}`.includes(API_DOMAIN_ENTITY)
    ) {
      return `api → domain/entities: ${pair}`
    }
    return null
  }

  const publicSurface = new RegExp(
    `^${targetModule}/(?:api/(?:facades|events)/|${targetModule}\\.module\\.ts$)`
  )
  if (publicSurface.test(targetRel)) return null
  if (CROSS_MODULE_ALLOWLIST.has(pair)) return null
  return `cross-module fora de api/facades: ${pair}`
}

// Tudo que a guarda de camada lê num arquivo de produção de módulo, junto: as
// arestas cobrem os relativos; o resto cobre pacote, alias e forma de arquivo.
function fileOffenses(rel: string, source: string): string[] {
  const abs = resolve(MODULES_DIR, rel)
  const offenses = [
    layoutOffense(rel),
    ...moduleReexportOffenses(rel, source),
    ...aliasOffenses(rel, source),
    ...domainPackageOffenses(rel, source),
  ].filter((offense): offense is string => offense !== null)
  if (layerOf(rel) !== "script") {
    offenses.push(
      ...rootConnectionOffenses(rel, abs, source),
      ...connectionPackageOffenses(rel, source),
      ...transactionCallOffenses(rel, source)
    )
  }
  return offenses
}

// As cinco tabelas que a allowlist nomeia e os três sítios de LEITURA que ela
// tem de continuar reprovando — a prova de que o par é estreito e não um
// curinga por pasta.
const USER_TABLE_REL = "identity/infrastructure/tables/user.table.ts"
const PROFESSIONAL_FK_TABLES = [
  "professional/infrastructure/tables/professional-profile.table.ts",
  "professional/infrastructure/tables/user-professional-area.table.ts",
  "professional/infrastructure/tables/user-professional-schedule-config.table.ts",
  "professional/infrastructure/tables/user-professional-service.table.ts",
  "professional/infrastructure/tables/user-scheduling-area.table.ts",
] as const
const PROFESSIONAL_READ_SITES = [
  "professional/infrastructure/professional-query.helpers.ts",
  "professional/infrastructure/repositories/drizzle-professional-assignment.repository.ts",
  "professional/infrastructure/repositories/drizzle-professional-directory.reader.ts",
] as const

function professionalUserTableEdge(importer: string): Edge {
  return {
    importer,
    target: toPosix(resolve(MODULES_DIR, USER_TABLE_REL)),
    importerModule: "professional",
    importerLayer: layerOf(importer),
  }
}

function isInstalledModule(name: string): boolean {
  const dir = resolve(MODULES_DIR, name)
  return existsSync(dir) && statSync(dir).isDirectory()
}

// Entrada morta = o módulo que IMPORTA está instalado e mesmo assim não faz
// mais a travessia. Entrada de módulo ausente não é morta, é inaplicável: esta
// allowlist viaja no kernel e `module add` instala a entrada depois — exigir a
// aresta reprovaria o template (kernel-only) e todo filho sem a entrada.
function staleAllowlistEntries(
  allowlist: Iterable<string>,
  pairs: ReadonlySet<string>,
  installed: (module: string) => boolean
): string[] {
  return [...allowlist].filter(
    (pair) => installed(pair.split("/")[0] ?? "") && !pairs.has(pair)
  )
}

describe("module-boundaries — import entre camadas e módulos segue a tabela do handbook", () => {
  it("nenhuma travessia proibida fora das allowlists", () => {
    const rels = productionFiles()
    const { edges, unresolved } = scanImports(rels)
    const offenders = [
      ...unresolved,
      ...edges.map(violationOf).filter((v): v is string => v !== null),
      ...rels.flatMap((rel) =>
        fileOffenses(rel, readFileSync(resolve(MODULES_DIR, rel), "utf8"))
      ),
    ]
    expect([...new Set(offenders)].sort()).toEqual([])
  })

  it("a varredura de módulos enxerga arestas quando há módulo instalado (sanidade)", () => {
    const installed = readdirSync(MODULES_DIR, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory()
    )
    expect(collectEdges().length > 0).toBe(installed.length > 0)
    expect(productionFiles().length > 0).toBe(installed.length > 0)
  })

  it("reprova application → infrastructure do próprio módulo", () => {
    expect(
      violationOf({
        importer: "agenda/application/x.use-case.ts",
        target: toPosix(
          resolve(
            MODULES_DIR,
            "agenda/infrastructure/repositories/y.repository.ts"
          )
        ),
        importerModule: "agenda",
        importerLayer: "application",
      })
    ).toBe(
      "application → infrastructure: agenda/application/x.use-case.ts -> agenda/infrastructure/repositories/y.repository.ts"
    )
  })

  it("reprova domain importando fora de domain/kernel", () => {
    expect(
      violationOf({
        importer: "agenda/domain/x.entity.ts",
        target: toPosix(
          resolve(MODULES_DIR, "agenda/application/y.use-case.ts")
        ),
        importerModule: "agenda",
        importerLayer: "domain",
      })
    ).toBe(
      "domain importa fora de domain/kernel: agenda/domain/x.entity.ts -> agenda/application/y.use-case.ts"
    )
  })

  it("aceita domain importando kernel", () => {
    expect(
      violationOf({
        importer: "agenda/domain/x.entity.ts",
        target: toPosix(resolve(KERNEL_PREFIX, "entity.ts")),
        importerModule: "agenda",
        importerLayer: "domain",
      })
    ).toBeNull()
  })

  it("domain não importa módulo do kernel, mas importa o resto do kernel", () => {
    const edge = (target: string): Edge => ({
      importer: "agenda/domain/x.entity.ts",
      target: toPosix(resolve(SRC_DIR, target)),
      importerModule: "agenda",
      importerLayer: "domain",
    })
    expect(violationOf(edge("shared/kernel/shared-kernel.module.ts"))).toBe(
      "módulo importa um módulo do kernel: agenda/domain/x.entity.ts -> shared/kernel/shared-kernel.module.ts"
    )
    expect(violationOf(edge("shared/infra/redis/redis.provider.ts"))).toBe(
      "domain importa fora de domain/kernel: agenda/domain/x.entity.ts -> shared/infra/redis/redis.provider.ts"
    )
  })

  it("módulo só sai de modules/ para shared/ — nunca para db/schema nem app.module (#71)", () => {
    const edge = (importer: string, target: string): Edge => ({
      importer,
      target: toPosix(resolve(SRC_DIR, target)),
      importerModule: "agenda",
      importerLayer: layerOf(importer),
    })
    const importer = "agenda/infrastructure/repositories/x.repository.ts"
    expect(violationOf(edge(importer, "db/schema.ts"))).toBe(
      `módulo importa fora de shared/: ${importer} -> db/schema.ts`
    )
    expect(violationOf(edge(importer, "app.module.ts"))).toBe(
      `módulo importa fora de shared/: ${importer} -> app.module.ts`
    )
    expect(
      violationOf(edge(importer, "shared/kernel/clock/clock.ts"))
    ).toBeNull()
  })

  it("módulo não importa módulo do kernel (o SharedKernelModule é do AppModule)", () => {
    expect(
      violationOf({
        importer: "agenda/agenda.module.ts",
        target: toPosix(
          resolve(SRC_DIR, "shared", "kernel", "shared-kernel.module.ts")
        ),
        importerModule: "agenda",
        importerLayer: "root",
      })
    ).toBe(
      "módulo importa um módulo do kernel: agenda/agenda.module.ts -> shared/kernel/shared-kernel.module.ts"
    )
  })

  it("api → domain/entities é reprovado; ports, errors e tipos de domínio passam (#72)", () => {
    const edge = (target: string): Edge => ({
      importer: "agenda/api/controllers/x.controller.ts",
      target: toPosix(resolve(MODULES_DIR, target)),
      importerModule: "agenda",
      importerLayer: "api",
    })
    expect(violationOf(edge("agenda/domain/ports/x.repository.ts"))).toBeNull()
    expect(violationOf(edge("agenda/domain/errors.ts"))).toBeNull()
    expect(violationOf(edge("agenda/domain/permission.types.ts"))).toBeNull()
    expect(violationOf(edge("agenda/domain/entities/x.entity.ts"))).toBe(
      "api → domain/entities: agenda/api/controllers/x.controller.ts -> agenda/domain/entities/x.entity.ts"
    )
  })

  it("só o RateLimitModule, importado pelo <módulo>.module.ts da raiz, escapa da proibição de módulo do kernel", () => {
    const rateLimit = toPosix(
      resolve(SRC_DIR, "shared", "kernel", "rate-limit", "rate-limit.module.ts")
    )
    const edge = (importer: string, target: string): Edge => ({
      importer,
      target,
      importerModule: "agenda",
      importerLayer: layerOf(importer),
    })
    expect(violationOf(edge("agenda/agenda.module.ts", rateLimit))).toBeNull()
    expect(
      violationOf(edge("agenda/application/x.use-case.ts", rateLimit))
    ).toBe(
      "módulo importa um módulo do kernel: agenda/application/x.use-case.ts -> shared/kernel/rate-limit/rate-limit.module.ts"
    )
  })

  it("arquivo de módulo fora das quatro camadas é reprovado, e o par module/config na raiz passa", () => {
    expect(layoutOffense("agenda/agenda.module.ts")).toBeNull()
    expect(layoutOffense("agenda/agenda.config.ts")).toBeNull()
    expect(layoutOffense("agenda/helpers.ts")).toBe(
      "arquivo de produção fora das camadas: agenda/helpers.ts"
    )
    expect(layoutOffense("agenda/adapters/x.ts")).toBe(
      "arquivo de produção fora das camadas: agenda/adapters/x.ts"
    )
    expect(layoutOffense("agenda/application/x.ts")).toBeNull()
    expect(layoutOffense("agenda/seeds/bootstrap.ts")).toBeNull()
  })

  it("application → <pasta fora das camadas> → infrastructure não vira atalho", () => {
    expect(layerOf("agenda/adapters/x.ts")).toBe("root")
    expect(layoutOffense("agenda/adapters/x.ts")).not.toBeNull()
  })

  it("só a superfície pública cruza módulo: facades, events e o <módulo>.module.ts da raiz", () => {
    const edge = (target: string): Edge => ({
      importer: "agenda/application/x.use-case.ts",
      target: toPosix(resolve(MODULES_DIR, target)),
      importerModule: "agenda",
      importerLayer: "application",
    })
    expect(violationOf(edge("billing/billing.module.ts"))).toBeNull()
    expect(violationOf(edge("billing/api/facades/x.facade.ts"))).toBeNull()
    expect(
      violationOf(edge("billing/infrastructure/x.module.ts"))
    ).not.toBeNull()
  })

  it("module.ts que reexporta interno é reprovado", () => {
    expect(
      moduleReexportOffenses(
        "agenda/agenda.module.ts",
        `export { Hidden } from "./infrastructure/hidden"\nimport { A } from "./a"`
      )
    ).toEqual([
      "module reexporta interno: agenda/agenda.module.ts:1 — ./infrastructure/hidden",
    ])
    expect(
      moduleReexportOffenses(
        "agenda/application/x.ts",
        `export { Hidden } from "./hidden"`
      )
    ).toEqual([])
  })

  it("domain só importa node:*, a allowlist de pacotes e o próprio domain/kernel", () => {
    const source = [
      `import { ulid } from "ulid"`,
      `import { Readable } from "node:stream"`,
      `import { Injectable } from "@nestjs/common"`,
      `import { z } from "zod"`,
      `import { eq } from "drizzle-orm"`,
    ].join("\n")
    expect(domainPackageOffenses("agenda/domain/x.ts", source)).toEqual([
      "domain importa pacote fora da allowlist: agenda/domain/x.ts:3 — @nestjs/common",
      "domain importa pacote fora da allowlist: agenda/domain/x.ts:4 — zod",
      "domain importa pacote fora da allowlist: agenda/domain/x.ts:5 — drizzle-orm",
    ])
    expect(domainPackageOffenses("agenda/application/x.ts", source)).toEqual([])
  })

  it("`pg` e drizzle-orm/node-postgres como valor reprovam; import type e outros subpaths não", () => {
    const rel = "agenda/infrastructure/x.ts"
    const source = [
      `import { Pool } from "pg"`,
      `import type { Pool as P } from "pg"`,
      `import { drizzle } from "drizzle-orm/node-postgres"`,
      `import { pgTable } from "drizzle-orm/pg-core"`,
    ].join("\n")
    expect(connectionPackageOffenses(rel, source)).toEqual([
      `módulo importa driver de conexão como valor: ${rel}:1 — pg`,
      `módulo importa driver de conexão como valor: ${rel}:3 — drizzle-orm/node-postgres`,
    ])
  })

  it(".transaction( num módulo é reprovado e comentário ou string que o cita não conta", () => {
    const rel = "agenda/infrastructure/x.repository.ts"
    const source = [
      `// db.transaction(async () => {})`,
      `const t = "db.transaction("`,
      `await this.db.transaction(async (tx) => tx)`,
    ].join("\n")
    expect(transactionCallOffenses(rel, source)).toEqual([
      `módulo chama .transaction( fora do TransactionManager: ${rel}:3`,
    ])
  })

  it("alias src/ não escapa da guarda", () => {
    expect(
      aliasOffenses(
        "agenda/application/x.ts",
        `import { y } from "src/modules/billing/api/facades/y.facade"`
      )
    ).toEqual([
      "module usa alias src/ em vez de caminho relativo: agenda/application/x.ts:1 — src/modules/billing/api/facades/y.facade",
    ])
  })

  it("api/events/ é superfície pública como api/facades/; application/events/ não é (KPB-05)", () => {
    const legal: Edge = {
      importer: "agenda/application/use-cases/x.use-case.ts",
      target: toPosix(
        resolve(MODULES_DIR, "billing/api/events/invoice-issued.event.ts")
      ),
      importerModule: "agenda",
      importerLayer: "application",
    }
    const illegal: Edge = {
      importer: "agenda/application/use-cases/x.use-case.ts",
      target: toPosix(
        resolve(
          MODULES_DIR,
          "billing/application/events/invoice-issued.event.ts"
        )
      ),
      importerModule: "agenda",
      importerLayer: "application",
    }
    expect(violationOf(legal)).toBeNull()
    expect(violationOf(illegal)).not.toBeNull()
  })

  it("allowlists de travessia sem entrada morta", () => {
    const pairs = new Set(
      collectEdges()
        .filter((e) => e.target.startsWith(toPosix(MODULES_DIR) + "/"))
        .map(
          (e) =>
            `${e.importer} -> ${e.target.slice(toPosix(MODULES_DIR).length + 1)}`
        )
    )
    expect(
      staleAllowlistEntries(CROSS_MODULE_ALLOWLIST, pairs, isInstalledModule)
    ).toEqual([])
    expect(
      staleAllowlistEntries(SAME_MODULE_ALLOWLIST, pairs, isInstalledModule)
    ).toEqual([])
  })

  it("entrada morta é só a do módulo instalado que perdeu a travessia", () => {
    const pair = `${PROFESSIONAL_FK_TABLES[0]} -> ${USER_TABLE_REL}`
    expect(staleAllowlistEntries([pair], new Set(), () => true)).toEqual([pair])
    expect(staleAllowlistEntries([pair], new Set([pair]), () => true)).toEqual(
      []
    )
    expect(staleAllowlistEntries([pair], new Set(), () => false)).toEqual([])
  })

  it("a allowlist do professional cobre a FK de schema e NÃO as leituras (AD-035)", () => {
    for (const table of PROFESSIONAL_FK_TABLES) {
      expect(violationOf(professionalUserTableEdge(table))).toBeNull()
    }
    for (const reader of PROFESSIONAL_READ_SITES) {
      expect(violationOf(professionalUserTableEdge(reader))).toBe(
        `cross-module fora de api/facades: ${reader} -> ${USER_TABLE_REL}`
      )
    }
  })
})

describe("module-boundaries — varredura de import", () => {
  it("enxerga aspas simples, aspas duplas e specifier não-relativo", () => {
    const source = [
      `import { A } from "./a"`,
      `import { B } from '../b'`,
      `import { C } from "src/shared/c"`,
      `export type { D } from "@workspace/d"`,
    ].join("\n")
    expect(parseImports(source).map((s) => s.specifier)).toEqual([
      "./a",
      "../b",
      "src/shared/c",
      "@workspace/d",
    ])
  })

  it("enxerga import multi-linha e reporta a linha de abertura", () => {
    const source = ["", "import {", "  A,", "  B,", "} from './ab'"].join("\n")
    expect(parseImports(source)).toEqual([
      {
        line: 2,
        clause: "{\n  A,\n  B,\n}",
        specifier: "./ab",
        reexport: false,
      },
    ])
  })

  it("enxerga import dinâmico, require, side-effect, export-from e typeof import()", () => {
    const source = [
      `import "./side-effect"`,
      `export * from "./barrel"`,
      `export * as ns from "./ns"`,
      `import legacy = require("./legacy")`,
      `const lazy = await import("./lazy")`,
      `const cjs = require("./cjs")`,
      `type T = typeof import("./only-type")`,
      `import type { A } from "./a"`,
    ].join("\n")
    expect(parseImports(source)).toEqual([
      { line: 1, clause: "", specifier: "./side-effect", reexport: false },
      { line: 2, clause: "*", specifier: "./barrel", reexport: true },
      { line: 3, clause: "* as ns", specifier: "./ns", reexport: true },
      { line: 4, clause: "legacy", specifier: "./legacy", reexport: false },
      { line: 5, clause: "", specifier: "./lazy", reexport: false },
      { line: 6, clause: "", specifier: "./cjs", reexport: false },
      { line: 7, clause: "", specifier: "./only-type", reexport: false },
      { line: 8, clause: "type { A }", specifier: "./a", reexport: false },
    ])
  })

  it("não vê import dentro de comentário ou de string", () => {
    const source = [
      `// import { A } from "./commented"`,
      `/* export * from "./block" */`,
      "const text = 'import { B } from \"./string\"'",
    ].join("\n")
    expect(parseImports(source)).toEqual([])
  })

  describe("resolução de alvo", () => {
    function withTree(files: readonly string[], check: (dir: string) => void) {
      const dir = mkdtempSync(join(tmpdir(), "resolve-target-"))
      try {
        for (const rel of files) {
          mkdirSync(dirname(resolve(dir, rel)), { recursive: true })
          writeFileSync(resolve(dir, rel), "export {}\n")
        }
        check(dir)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }

    it("o specifier com .js resolve no .ts e o diretório no index.ts", () => {
      withTree(["a.ts", "pasta/index.ts", "data.json"], (dir) => {
        const importer = resolve(dir, "main.ts")
        expect(resolveTarget(importer, "./a.js")).toBe(resolve(dir, "a.ts"))
        expect(resolveTarget(importer, "./pasta")).toBe(
          resolve(dir, "pasta", "index.ts")
        )
        expect(resolveTarget(importer, "./data.json")).toBe(
          resolve(dir, "data.json")
        )
        expect(resolveTarget(importer, "./ausente")).toBeNull()
        expect(resolveTarget(importer, "vitest")).toBeNull()
      })
    })
  })

  it("separa binding type-only de binding de valor", () => {
    expect(bindingsIn("type { A, B }")).toEqual([
      { name: "A", typeOnly: true },
      { name: "B", typeOnly: true },
    ])
    expect(bindingsIn("{ A, type B as C }")).toEqual([
      { name: "A", typeOnly: false },
      { name: "B", typeOnly: true },
    ])
    expect(bindingsIn("* as db")).toEqual([{ name: "*", typeOnly: false }])
  })
})

describe("module-boundaries — nenhum módulo enxerga a conexão raiz do banco", () => {
  const FAKE_REL =
    "guest/infrastructure/repositories/drizzle-fake.repository.ts"
  const FAKE_ABS = resolve(MODULES_DIR, FAKE_REL)
  const RELATIVE = "../../../../shared/infra/database/drizzle.provider"

  const offensesOf = (source: string): string[] =>
    rootConnectionOffenses(FAKE_REL, FAKE_ABS, source)

  it("o caminho relativo do fixture resolve no drizzle.provider real", () => {
    expect(resolveTarget(FAKE_ABS, RELATIVE)).toBe(ROOT_CONNECTION)
  })

  it("nenhum arquivo de produção em src/modules importa a conexão raiz", () => {
    const offenders = productionFiles()
      .filter((rel) => layerOf(rel) !== "script")
      .flatMap((rel) => {
        const abs = resolve(MODULES_DIR, rel)
        return rootConnectionOffenses(rel, abs, readFileSync(abs, "utf8"))
      })
    expect(offenders.sort()).toEqual([])
  })

  it("reprova DRIZZLE nomeando arquivo e linha", () => {
    expect(offensesOf(`import { DRIZZLE } from "${RELATIVE}"`)).toEqual([
      `módulo importa a conexão raiz: ${FAKE_REL}:1 — DRIZZLE`,
    ])
  })

  it("reprova PG_POOL, DrizzleDb, DrizzleTx e DrizzleSchema", () => {
    for (const name of ["PG_POOL", "DrizzleDb", "DrizzleTx", "DrizzleSchema"]) {
      expect(offensesOf(`import type { ${name} } from "${RELATIVE}"`)).toEqual([
        `módulo importa a conexão raiz: ${FAKE_REL}:1 — ${name}`,
      ])
    }
  })

  it("aceita DrizzleExecutor type-only, no statement ou inline", () => {
    expect(
      offensesOf(`import type { DrizzleExecutor } from "${RELATIVE}"`)
    ).toEqual([])
    expect(
      offensesOf(`import { type DrizzleExecutor } from '${RELATIVE}'`)
    ).toEqual([])
  })

  it("reprova DrizzleExecutor importado como valor", () => {
    expect(offensesOf(`import { DrizzleExecutor } from "${RELATIVE}"`)).toEqual(
      [`módulo importa a conexão raiz: ${FAKE_REL}:1 — DrizzleExecutor`]
    )
  })

  it("reprova specifier não-relativo, que a varredura antiga não via", () => {
    const source = `import { DRIZZLE } from "src/shared/infra/database/drizzle.provider"`
    expect([...source.matchAll(/from "(\.[^"]+)"/g)]).toEqual([])
    expect(offensesOf(source)).toEqual([
      `módulo importa a conexão raiz: ${FAKE_REL}:1 — DRIZZLE`,
    ])
  })

  it("reprova import multi-linha que mistura valor e tipo", () => {
    const source = [
      `import {`,
      `  DRIZZLE,`,
      `  type DrizzleExecutor,`,
      `} from "${RELATIVE}"`,
    ].join("\n")
    expect(offensesOf(source)).toEqual([
      `módulo importa a conexão raiz: ${FAKE_REL}:1 — DRIZZLE`,
    ])
  })

  it("reprova só os bindings proibidos quando DrizzleExecutor vem junto", () => {
    const source = `import type { DrizzleDb, DrizzleExecutor } from "${RELATIVE}"`
    expect(offensesOf(source)).toEqual([
      `módulo importa a conexão raiz: ${FAKE_REL}:1 — DrizzleDb`,
    ])
  })

  it("a pasta shared/infra/database inteira é privada: pool, config e clients dedicados (#72)", () => {
    const base = "../../../../shared/infra/database"
    expect(
      offensesOf(`import { ApplicationPool } from "${base}/application-pool"`)
    ).toEqual([
      `módulo importa a conexão raiz: ${FAKE_REL}:1 — ApplicationPool`,
    ])
    expect(
      offensesOf(`import { poolConfig } from "${base}/connection-config"`)
    ).toEqual([`módulo importa a conexão raiz: ${FAKE_REL}:1 — poolConfig`])
    expect(
      offensesOf(
        `import { DedicatedClientFactory } from "${base}/dedicated-client.factory"`
      )
    ).toEqual([
      `módulo importa a conexão raiz: ${FAKE_REL}:1 — DedicatedClientFactory`,
    ])
  })

  it("DrizzleExecutor type-only só vale vindo do drizzle.provider", () => {
    const base = "../../../../shared/infra/database"
    expect(
      offensesOf(
        `import type { DrizzleExecutor } from "${base}/application-pool"`
      )
    ).toEqual([
      `módulo importa a conexão raiz: ${FAKE_REL}:1 — DrizzleExecutor`,
    ])
  })

  it("import sem binding, dinâmico ou require da pasta do banco reprova", () => {
    const base = "../../../../shared/infra/database"
    for (const source of [
      `import "${base}/application-pool"`,
      `const m = await import("${base}/application-pool")`,
      `const m = require("${base}/application-pool")`,
    ]) {
      expect(offensesOf(source)).toEqual([
        `módulo importa a conexão raiz: ${FAKE_REL}:1 — (sem binding)`,
      ])
    }
  })

  it("não confunde import de outro alvo com a conexão raiz", () => {
    expect(
      offensesOf(`import { DRIZZLE } from "./drizzle-fake.helper"`)
    ).toEqual([])
  })
})

// RULE A (design C-GUARD-API): o kernel não conhece produto — nenhum arquivo de
// produção em shared/** importa modules/**, nem nada fora de shared/** (o
// `db/schema` que reexporta as tabelas de todo módulo, o `app.module`, uma
// pasta nova de src/). `import type` conta como import: o tipo de produto some
// na compilação, mas a dependência de design fica. Import relativo que não
// resolve reprova — um alvo que a varredura não acha é uma aresta sem regra.
const MODULES_SPECIFIER = /(?:^|\/)src\/modules\//

// `shared/test/**` é o harness dos specs: sobe o AppModule de verdade (e2e),
// lê o schema agregado (db de integração) e os URIs de container de
// `apps/api/test/setup`. É a única parte de shared/ que enxerga a raiz de
// composição, porque existe para montá-la — o resto do kernel não.
function isSharedTestHarness(rel: string): boolean {
  return rel.startsWith("test/")
}

function sharedOffenses(
  rel: string,
  importerAbs: string,
  source: string
): string[] {
  const modulesPrefix = toPosix(MODULES_DIR) + "/"
  const sharedPrefix = toPosix(SHARED_DIR) + "/"
  const offenses: string[] = []
  for (const statement of parseImports(source)) {
    if (statement.specifier.startsWith(".")) {
      const resolved = resolveTarget(importerAbs, statement.specifier)
      if (!resolved) {
        offenses.push(
          `import relativo não resolvido: ${rel}:${statement.line} -> ${statement.specifier}`
        )
        continue
      }
      const target = toPosix(resolved)
      if (target.startsWith(modulesPrefix)) {
        offenses.push(
          `shared importa modules: ${rel} -> ${target.slice(modulesPrefix.length)}`
        )
      } else if (
        !target.startsWith(sharedPrefix) &&
        !isSharedTestHarness(rel)
      ) {
        offenses.push(
          `shared importa fora de shared/: ${rel} -> ${toPosix(relative(SRC_DIR, target))}`
        )
      }
      continue
    }
    if (MODULES_SPECIFIER.test(statement.specifier)) {
      offenses.push(`shared importa modules: ${rel} -> ${statement.specifier}`)
    }
  }
  return offenses
}

describe("module-boundaries — RULE A: shared/** nunca importa modules/**", () => {
  const FAKE_REL = "infra/fake-kernel-consumer.ts"
  const FAKE_ABS = resolve(SHARED_DIR, FAKE_REL)
  // Único alvo real sob modules/ num template kernel-only — serve de prova de
  // que o resolvedor de caminho relativo do guard ainda encontra a pasta.
  const RELATIVE = "../../modules/module-boundaries.spec"

  const offensesOf = (source: string): string[] =>
    sharedOffenses(FAKE_REL, FAKE_ABS, source)

  it("o caminho relativo do fixture resolve num arquivo real de modules", () => {
    expect(resolveTarget(FAKE_ABS, RELATIVE)).toBe(
      resolve(MODULES_DIR, "module-boundaries.spec.ts")
    )
  })

  it("a varredura enxerga os arquivos de produção de shared (sanidade)", () => {
    expect(productionFilesIn(SHARED_DIR).length).toBeGreaterThan(20)
  })

  it("a varredura de shared resolve centenas de arestas, não zero (sanidade do extrator)", () => {
    const resolved = productionFilesIn(SHARED_DIR).flatMap((rel) => {
      const abs = resolve(SHARED_DIR, rel)
      return parseImports(readFileSync(abs, "utf8"))
        .filter((statement) => statement.specifier.startsWith("."))
        .map((statement) => resolveTarget(abs, statement.specifier))
    })
    expect(resolved.length).toBeGreaterThan(200)
    expect(resolved.filter((target) => target === null)).toEqual([])
  })

  it("reprova import de shared para db/schema ou app.module", () => {
    expect(offensesOf(`import * as schema from "../../db/schema"`)).toEqual([
      `shared importa fora de shared/: ${FAKE_REL} -> db/schema.ts`,
    ])
    expect(offensesOf(`import { AppModule } from "../../app.module"`)).toEqual([
      `shared importa fora de shared/: ${FAKE_REL} -> app.module.ts`,
    ])
  })

  it("o harness de shared/test pode alcançar a raiz de composição e apps/api/test, e só ele", () => {
    const harness = "test/e2e/app.ts"
    const abs = resolve(SHARED_DIR, harness)
    expect(
      sharedOffenses(
        harness,
        abs,
        `import { AppModule } from "../../../app.module"`
      )
    ).toEqual([])
    expect(
      sharedOffenses(
        "infra/x.ts",
        resolve(SHARED_DIR, "infra/x.ts"),
        `import { AppModule } from "../../app.module"`
      )
    ).toEqual([`shared importa fora de shared/: infra/x.ts -> app.module.ts`])
  })

  it("reprova import relativo que não resolve", () => {
    expect(offensesOf(`import { X } from "../ausente"`)).toEqual([
      `import relativo não resolvido: ${FAKE_REL}:1 -> ../ausente`,
    ])
  })

  it("nenhum arquivo de produção em src/shared importa src/modules", () => {
    const offenders = productionFilesIn(SHARED_DIR).flatMap((rel) => {
      const abs = resolve(SHARED_DIR, rel)
      return sharedOffenses(rel, abs, readFileSync(abs, "utf8"))
    })
    expect(offenders.sort()).toEqual([])
  })

  it("reprova import de valor nomeando file → target", () => {
    expect(offensesOf(`import { anything } from "${RELATIVE}"`)).toEqual([
      `shared importa modules: ${FAKE_REL} -> module-boundaries.spec.ts`,
    ])
  })

  it("reprova import type — o tipo de produto também é dependência", () => {
    expect(offensesOf(`import type { Anything } from "${RELATIVE}"`)).toEqual([
      `shared importa modules: ${FAKE_REL} -> module-boundaries.spec.ts`,
    ])
  })

  it("reprova specifier não-relativo para src/modules", () => {
    expect(
      offensesOf(`import { X } from "src/modules/agenda/api/facades/y.facade"`)
    ).toEqual([
      `shared importa modules: ${FAKE_REL} -> src/modules/agenda/api/facades/y.facade`,
    ])
  })

  it("não reprova import interno de shared nem pacote externo", () => {
    const source = [
      `import { Injectable } from "@nestjs/common"`,
      `import { LoggerFactory } from "../kernel/logging/logger.factory"`,
    ].join("\n")
    expect(offensesOf(source)).toEqual([])
  })
})

// RULE E (#73): o build não leva suporte de teste. `nest-cli.json` põe
// `*.spec.ts`, `testing/`, `__e2e__/`, `parity/` e `*.fixture.ts` em `ignore`:
// um arquivo de produção que os importe tipa e passa todo teste, e só quebra no
// `dist` com módulo ausente. A lista vem do próprio nest-cli.json, então
// acrescentar um glob lá já entra aqui. `shared/test/**` (o harness dos specs)
// é suporte de teste mesmo sem estar no `ignore`: nenhum consumidor de runtime
// o carrega, e produção também não pode importá-lo.
function buildIgnoreGlobs(): string[] {
  const config = JSON.parse(
    readFileSync(resolve(SRC_DIR, "..", "nest-cli.json"), "utf8")
  ) as {
    compilerOptions?: { builder?: { options?: { ignore?: string[] } } }
  }
  return config.compilerOptions?.builder?.options?.ignore ?? []
}

function globToRegExp(glob: string): RegExp {
  let pattern = ""
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index)
    if (char === "*" && glob.charAt(index + 1) === "*") {
      if (glob.charAt(index + 2) === "/") {
        pattern += "(?:.*/)?"
        index += 2
      } else {
        pattern += ".*"
        index += 1
      }
    } else if (char === "*") {
      pattern += "[^/]*"
    } else {
      pattern += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    }
  }
  return new RegExp(`^${pattern}$`)
}

const BUILD_IGNORE = buildIgnoreGlobs().map(globToRegExp)

function isTestSupport(relToSrc: string): boolean {
  const path = `src/${relToSrc}`
  return (
    relToSrc.startsWith("shared/test/") ||
    BUILD_IGNORE.some((pattern) => pattern.test(path))
  )
}

function buildLeakOffenses(
  relToSrc: string,
  importerAbs: string,
  source: string
): string[] {
  if (isTestSupport(relToSrc)) return []
  const offenses: string[] = []
  for (const statement of parseImports(source)) {
    const target = resolveTarget(importerAbs, statement.specifier)
    if (target === null) continue
    const targetRel = toPosix(relative(SRC_DIR, target))
    if (targetRel.startsWith("..") || isTestSupport(targetRel)) {
      offenses.push(
        `produção importa suporte de teste fora do build: ${relToSrc}:${statement.line} -> ${targetRel}`
      )
    }
  }
  return offenses
}

describe("module-boundaries — RULE E: produção não importa o que o build ignora", () => {
  it("o nest-cli.json declara os globs de suporte de teste (sanidade da fonte)", () => {
    expect(BUILD_IGNORE.length).toBeGreaterThanOrEqual(5)
    expect(isTestSupport("shared/x.spec.ts")).toBe(true)
    expect(isTestSupport("modules/a/testing/seed.ts")).toBe(true)
    expect(isTestSupport("modules/a/__e2e__/helper.ts")).toBe(true)
    expect(isTestSupport("modules/a/user.fixture.ts")).toBe(true)
    expect(isTestSupport("shared/test/e2e/app.ts")).toBe(true)
    expect(isTestSupport("modules/a/application/x.use-case.ts")).toBe(false)
  })

  it("nenhum arquivo de produção de src/ importa suporte de teste", () => {
    const rels = readdirSync(SRC_DIR, { recursive: true, encoding: "utf8" })
      .map(toPosix)
      .filter((rel) => rel.endsWith(".ts") && !isTestSupport(rel))
    expect(rels.length).toBeGreaterThan(100)
    const offenders = rels.flatMap((rel) => {
      const abs = resolve(SRC_DIR, rel)
      return buildLeakOffenses(rel, abs, readFileSync(abs, "utf8"))
    })
    expect(offenders.sort()).toEqual([])
  })

  it("reprova produção que importa testing/, shared/test ou o que sai de src/", () => {
    const rel = "modules/agenda/application/x.use-case.ts"
    const importer = resolve(SRC_DIR, rel)
    const leak = (source: string): string[] =>
      buildLeakOffenses(rel, importer, source)
    expect(leak(`import { s } from "../../module-boundaries.spec"`)).toEqual([
      `produção importa suporte de teste fora do build: ${rel}:1 -> modules/module-boundaries.spec.ts`,
    ])
    expect(leak(`import { app } from "../../../shared/test/e2e/app"`)).toEqual([
      `produção importa suporte de teste fora do build: ${rel}:1 -> shared/test/e2e/app.ts`,
    ])
    expect(leak(`import { t } from "../../../../test/setup/unit-env"`)).toEqual(
      [
        `produção importa suporte de teste fora do build: ${rel}:1 -> ../test/setup/unit-env.ts`,
      ]
    )
  })

  it("arquivo que o build já ignora pode importar suporte de teste", () => {
    expect(
      buildLeakOffenses(
        "modules/module-boundaries.spec.ts",
        resolve(MODULES_DIR, "module-boundaries.spec.ts"),
        `import { s } from "./template-kernel-only.spec"`
      )
    ).toEqual([])
  })
})

// RULE C (design § 2.4): o vocabulário do kernel não conhece módulo. Nenhum
// token de identity/attachment/audit/notification/tag sobrevive na casca do
// template — nem em código, nem em comentário, nem em string. Cada token some
// junto com a entrada que o define; reencontrá-lo aqui significa que a entrada
// vazou de volta pro kernel.
const FORBIDDEN_TOKENS: readonly { label: string; pattern: RegExp }[] = [
  { label: "identity", pattern: /\bidentity\b/ },
  { label: "IdentityModule", pattern: /IdentityModule/ },
  { label: "accessProfile", pattern: /accessProfile/ },
  { label: "access_profile", pattern: /access_profile/ },
  { label: "AccessProfile", pattern: /AccessProfile/ },
  { label: "PermissionsGuard", pattern: /PermissionsGuard/ },
  { label: "permissionCatalog", pattern: /permissionCatalog/ },
  { label: "uploadProfile", pattern: /uploadProfile/ },
  { label: "UploadProfile", pattern: /UploadProfile/ },
  { label: "auditTrail", pattern: /auditTrail/ },
  { label: "audit_trail", pattern: /audit_trail/ },
  { label: "AuditRegistry", pattern: /AuditRegistry/ },
  { label: "NotificationModule", pattern: /NotificationModule/ },
  { label: "notification_", pattern: /\bnotification_/ },
  { label: "TagModule", pattern: /TagModule/ },
  { label: "tag. (prefixo de schema)", pattern: /"?\btag"?\.[a-z_]/ },
]

// Casca web ativa: numa cópia renderizada só `apps/web` existe; no template
// só `apps/web-vite` (e, a partir do T7, também `apps/web-next`) — a varredura
// soma tudo que encontrar, nunca assume uma única casca fixa (RULE C, CAT-03).
const WEB_SHELL_NAMES = ["web", "web-vite", "web-next"] as const

function webShellRoots(): string[] {
  return WEB_SHELL_NAMES.map((name) =>
    resolve(SRC_DIR, "..", "..", name)
  ).filter((dir) => existsSync(dir))
}

// Só o que a tabela de ownership de docs/dev/template.md chama de plataforma.
// `pages/`, `_pages/`, `shared/ui` e `app/<rota>` inteiros são do produto: a
// regra é a mesma no template e num produto gerado, sem detectar onde roda, e
// uma página de produto que cite `identity` não reprova a suíte da api (#49).
//
// `app/` é a camada FSD na Vite shell; no Next `app/` é reservado pelo
// framework e a camada vira `_app/` — as duas entram, e a que não existir some
// na varredura.
const WEB_PLATFORM_DIRS = [
  "src/app",
  "src/_app",
  "src/shared/config",
  "src/shared/lib",
  "src/shared/store",
  "src/shared/test",
  "src/pages/error",
  "src/pages/home",
  "src/pages/not-found",
  "src/_pages/error",
  "src/_pages/home",
  "src/_pages/not-found",
] as const

// Arquivos que o template entrega na raiz `app/` do Next (a rota do produto é
// `app/<rota>/page.tsx`, que fica de fora).
const WEB_PLATFORM_FILES = [
  "app/error.tsx",
  "app/inicio/page.tsx",
  "app/layout.tsx",
  "app/not-found.tsx",
  "app/page.tsx",
] as const

// Slots do produto dentro das árvores da plataforma: nascem como no-op e o
// produto os edita.
const WEB_PRODUCT_SLOTS = [
  "src/app/router/product-routes.tsx",
  "src/_app/layout/product-shell.tsx",
  "src/_app/product/register.ts",
] as const

type WebSurface = { roots: string[]; excluded: string[] }

function webShellSurface(shellRoot: string): WebSurface {
  return {
    roots: [...WEB_PLATFORM_DIRS, ...WEB_PLATFORM_FILES].map((rel) =>
      resolve(shellRoot, rel)
    ),
    excluded: WEB_PRODUCT_SLOTS.map((rel) => resolve(shellRoot, rel)),
  }
}

// O que cada casca tem de ter para a varredura valer: as quatro pastas de
// `shared/` da plataforma e o `app/` da camada FSD (`src/app` no Vite, `src/_app`
// mais os arquivos de `app/` no Next). As páginas `home`/`error`/`not-found` são
// do template mas o produto as troca, então não são obrigatórias.
/** Caminhos que o produto declarou apagados (`.platform-deleted`, um por linha). */
function deletedOnPurpose(projectRoot: string): Set<string> {
  const listFile = resolve(projectRoot, ".platform-deleted")
  if (!existsSync(listFile)) return new Set()
  return new Set(
    readFileSync(listFile, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => resolve(projectRoot, line))
  )
}

function requiredWebRoots(shellRoot: string): string[] {
  const isNext = existsSync(resolve(shellRoot, "src", "_app"))
  const deleted = deletedOnPurpose(resolve(shellRoot, "..", ".."))
  return [
    ...["config", "lib", "store", "test"].map((dir) =>
      resolve(shellRoot, "src", "shared", dir)
    ),
    resolve(shellRoot, "src", isNext ? "_app" : "app"),
    ...(isNext
      ? WEB_PLATFORM_FILES.map((rel) => resolve(shellRoot, rel)).filter(
          (file) => !deleted.has(file)
        )
      : []),
  ]
}

// Raiz que some do disco sai da varredura sem aviso: renomear `src/lib` deixa
// o kernel sem guarda e a suíte verde. Por isso a lista de raízes obrigatórias
// (abaixo) é afirmada à parte.
function missingRoots(roots: readonly string[]): string[] {
  return roots.filter((root) => !existsSync(root))
}

function collectSurfaceFiles(
  roots: readonly string[],
  excluded: ReadonlySet<string>
): string[] {
  const files: string[] = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    if (statSync(root).isFile()) {
      if (!excluded.has(root)) files.push(root)
      continue
    }
    for (const entry of readdirSync(root, {
      recursive: true,
      encoding: "utf8",
    })) {
      const abs = resolve(root, entry)
      if (excluded.has(abs)) continue
      if (isScannedFile(abs) && statSync(abs).isFile()) files.push(abs)
    }
  }
  return files
}

function webShellSurfaceFiles(shellRoot: string): string[] {
  const { roots, excluded } = webShellSurface(shellRoot)
  return collectSurfaceFiles(roots, new Set(excluded))
}

const WEB_SURFACES = webShellRoots().map(webShellSurface)

const KERNEL_SURFACE: readonly string[] = [
  SHARED_DIR,
  resolve(SRC_DIR, "app.module.ts"),
  resolve(SRC_DIR, "db", "schema.ts"),
  resolve(SRC_DIR, "openapi"),
  resolve(SRC_DIR, "docs"),
  resolve(SRC_DIR, "..", "test"),
  ...WEB_SURFACES.flatMap((surface) => surface.roots),
]

const KERNEL_SURFACE_EXCLUDED: ReadonlySet<string> = new Set(
  WEB_SURFACES.flatMap((surface) => surface.excluded)
)

// Um nome de módulo sobrevive em dois lugares deliberados. (1) A fixture de
// teste: existe para simular a entrada que não está instalada, então o arquivo
// inteiro sai da varredura. (2) O harness de truncamento (test-db.ts): precisa
// do schema de cada entry instalada para truncar suas tabelas entre testes. Esse
// segundo é dispensado LINHA A LINHA, não o arquivo: só a linha que casa um
// padrão abaixo é isenta, e um token novo no mesmo arquivo reprova. Padrão que
// não casa mais nenhuma linha vira allowlist morta (o caso "a allowlist de
// test-db.ts é ganha" cobra).
const TOKEN_FILE_ALLOWLIST = /(?:^|\/)shared\/test\/.*\.fixture\.ts$/

const TOKEN_LINE_ALLOWLIST: readonly {
  file: RegExp
  line: RegExp
  reason: string
}[] = [
  {
    file: /(?:^|\/)apps\/api\/test\/setup\/test-db\.ts$/,
    line: /schema identity entre testes/,
    reason: "docblock do truncate do identity",
  },
  {
    file: /(?:^|\/)apps\/api\/test\/setup\/test-db\.ts$/,
    line: /\bidentity\.(?:auth_events|verification_tokens|permission_templates|sessions|users)\b/,
    reason: "tabelas que truncateIdentity limpa",
  },
  {
    file: /(?:^|\/)apps\/api\/test\/setup\/test-db\.ts$/,
    line: /TRUNCATE TABLE tag\.tags\b/,
    reason: "tabela que truncateTag limpa",
  },
]

function isScannedFile(path: string): boolean {
  return (
    (path.endsWith(".ts") || path.endsWith(".tsx")) &&
    !TOKEN_FILE_ALLOWLIST.test(toPosix(path))
  )
}

function isAllowedTokenLine(file: string, line: string): boolean {
  return TOKEN_LINE_ALLOWLIST.some(
    (entry) => entry.file.test(toPosix(file)) && entry.line.test(line)
  )
}

function kernelSurfaceFiles(): string[] {
  return collectSurfaceFiles(KERNEL_SURFACE, KERNEL_SURFACE_EXCLUDED)
}

function surfaceOffenses(shellRoot: string): string[] {
  const offenses: string[] = []
  for (const abs of webShellSurfaceFiles(shellRoot)) {
    offenses.push(...tokenOffensesIn(abs, readFileSync(abs, "utf8")))
  }
  return offenses
}

function tokenOffensesIn(rel: string, source: string): string[] {
  const offenses: string[] = []
  const lines = source.split("\n")
  for (const [index, line] of lines.entries()) {
    if (isAllowedTokenLine(rel, line)) continue
    for (const token of FORBIDDEN_TOKENS) {
      if (token.pattern.test(line)) {
        offenses.push(`${rel}:${index + 1} — ${token.label}`)
      }
    }
  }
  return offenses
}

describe("module-boundaries — RULE C: o vocabulário do kernel não conhece módulo", () => {
  it("a varredura enxerga a casca do template, api e web (sanidade)", () => {
    const files = kernelSurfaceFiles().map(toPosix)
    expect(files.length).toBeGreaterThan(50)
    expect(
      files.some((file) => /\/apps\/web(-vite|-next)?\/src\/_?app\//.test(file))
    ).toBe(true)
    expect(files.some((file) => file.includes("/apps/api/src/shared/"))).toBe(
      true
    )
    expect(files).toContain(toPosix(resolve(SRC_DIR, "app.module.ts")))
    expect(files).toContain(toPosix(resolve(SRC_DIR, "db", "schema.ts")))
  })

  it("webShellRoots() resolve só as cascas web existentes — template ou produto (CAT-03)", () => {
    const roots = webShellRoots().map(toPosix)
    const appsDir = resolve(SRC_DIR, "..", "..")
    const existing = ["web", "web-vite", "web-next"]
      .map((name) => resolve(appsDir, name))
      .filter((dir) => existsSync(dir))
      .map(toPosix)
    expect(existing.length).toBeGreaterThan(0)
    expect(roots).toEqual(existing)
  })

  it("KERNEL_SURFACE inclui src/app/** e src/_app/** de cada casca web", () => {
    for (const root of webShellRoots()) {
      expect(KERNEL_SURFACE).toContain(resolve(root, "src", "app"))
      expect(KERNEL_SURFACE).toContain(resolve(root, "src", "_app"))
    }
  })

  it("KERNEL_SURFACE inclui apps/api/test, src/openapi e src/docs (BRAND-07)", () => {
    expect(KERNEL_SURFACE).toContain(resolve(SRC_DIR, "openapi"))
    expect(KERNEL_SURFACE).toContain(resolve(SRC_DIR, "docs"))
    expect(KERNEL_SURFACE).toContain(resolve(SRC_DIR, "..", "test"))
  })

  it("KERNEL_SURFACE inclui só as páginas que o template entrega, nunca src/pages inteiro (#49)", () => {
    for (const root of webShellRoots()) {
      expect(KERNEL_SURFACE).not.toContain(resolve(root, "src", "pages"))
      expect(KERNEL_SURFACE).not.toContain(resolve(root, "src", "_pages"))
      expect(KERNEL_SURFACE).not.toContain(resolve(root, "src", "shared"))
      expect(KERNEL_SURFACE).toContain(resolve(root, "src", "shared", "lib"))
    }
  })

  describe("superfície web do produto fica de fora (#49)", () => {
    function withShell(
      layout: Record<string, string>,
      check: (shellRoot: string) => void
    ): void {
      const shellRoot = mkdtempSync(join(tmpdir(), "web-surface-"))
      try {
        for (const [rel, content] of Object.entries(layout)) {
          const abs = resolve(shellRoot, rel)
          mkdirSync(dirname(abs), { recursive: true })
          writeFileSync(abs, content)
        }
        check(shellRoot)
      } finally {
        rmSync(shellRoot, { recursive: true, force: true })
      }
    }

    function scannedRel(shellRoot: string): string[] {
      return webShellSurfaceFiles(shellRoot)
        .map((abs) => toPosix(abs).slice(toPosix(shellRoot).length + 1))
        .sort()
    }

    it("página de produto e product-routes.tsx com `identity` não entram; arquivo do kernel em app/ entra", () => {
      withShell(
        {
          "src/app/router/shell.tsx": "export const shell = 1\n",
          "src/app/router/product-routes.tsx": "import '@/entities/identity'\n",
          "src/pages/checkout/ui/checkout-page.tsx":
            "import '@/entities/identity'\n",
          "src/pages/home/ui/home-page.tsx": "export const home = 1\n",
          "src/shared/ui/button.tsx": "// identity\n",
          "src/shared/lib/problem-details.ts": "export const p = 1\n",
        },
        (shellRoot) => {
          expect(scannedRel(shellRoot)).toEqual([
            "src/app/router/shell.tsx",
            "src/pages/home/ui/home-page.tsx",
            "src/shared/lib/problem-details.ts",
          ])
        }
      )
    })

    it("um token no kernel de app/ continua sendo ofensa", () => {
      withShell(
        { "src/app/router/shell.tsx": "import '@/entities/identity'\n" },
        (shellRoot) => {
          const offenses = surfaceOffenses(shellRoot)
          expect(offenses).toHaveLength(1)
        }
      )
    })

    it("Next: slots do produto e rotas app/<rota> ficam de fora, o resto do _app e app/ do template entra", () => {
      withShell(
        {
          "src/_app/layout/product-shell.tsx": "// identity\n",
          "src/_app/product/register.ts": "// identity\n",
          "src/_app/product/seams.tsx": "export const s = 1\n",
          "src/_app/layout/root-layout.tsx": "export const r = 1\n",
          "src/_pages/billing/ui/billing-page.tsx": "// identity\n",
          "src/shared/ui/card.tsx": "// identity\n",
          "app/layout.tsx": "export const l = 1\n",
          "app/billing/page.tsx": "// identity\n",
        },
        (shellRoot) => {
          expect(scannedRel(shellRoot)).toEqual([
            "app/layout.tsx",
            "src/_app/layout/root-layout.tsx",
            "src/_app/product/seams.tsx",
          ])
        }
      )
    })
  })

  it("a varredura alcança de fato apps/api/test e apps/api/src/openapi", () => {
    const files = kernelSurfaceFiles().map(toPosix)
    expect(files).toContain(
      toPosix(resolve(SRC_DIR, "..", "test", "setup", "unit-env.ts"))
    )
    expect(files).toContain(
      toPosix(resolve(SRC_DIR, "..", "test", "setup", "e2e-env.ts"))
    )
    expect(
      files.some((file) =>
        file.endsWith("/apps/api/src/openapi/openapi-config.spec.ts")
      )
    ).toBe(true)
  })

  it("a allowlist de test-db.ts é ganha linha a linha: o arquivo é varrido e cada padrão ainda casa", () => {
    const testDbPath = resolve(SRC_DIR, "..", "test", "setup", "test-db.ts")
    const source = readFileSync(testDbPath, "utf8")
    const rel = toPosix(testDbPath).slice(
      toPosix(resolve(SRC_DIR, "..", "..", "..")).length + 1
    )
    // O arquivo continua na varredura e, com a allowlist por linha, não ofende.
    expect(kernelSurfaceFiles().map(toPosix)).toContain(toPosix(testDbPath))
    expect(tokenOffensesIn(rel, source)).toEqual([])
    // Sem a allowlist ele ofende, e cada padrão dela isenta ao menos uma linha.
    expect(tokenOffensesIn("outro.ts", source)).not.toEqual([])
    const lines = source.split("\n")
    const dead = TOKEN_LINE_ALLOWLIST.filter(
      (entry) => !lines.some((line) => entry.line.test(line))
    ).map((entry) => entry.reason)
    expect(dead).toEqual([])
  })

  it("um token novo em test-db.ts, fora das linhas isentas, reprova", () => {
    const rel = "apps/api/test/setup/test-db.ts"
    expect(
      tokenOffensesIn(
        rel,
        [
          `await pool.query("TRUNCATE TABLE tag.tags")`,
          `import { IdentityModule } from "x"`,
          `await pool.query("DELETE FROM notification_deliveries")`,
        ].join("\n")
      )
    ).toEqual([`${rel}:2 — IdentityModule`, `${rel}:3 — notification_`])
  })

  it("toda raiz obrigatória da superfície existe — raiz renomeada reprova em vez de sumir da varredura", () => {
    const required = [
      SHARED_DIR,
      resolve(SRC_DIR, "app.module.ts"),
      resolve(SRC_DIR, "db", "schema.ts"),
      resolve(SRC_DIR, "openapi"),
      resolve(SRC_DIR, "docs"),
      resolve(SRC_DIR, "..", "test"),
      ...webShellRoots().flatMap(requiredWebRoots),
    ]
    expect(missingRoots(required).map(toPosix)).toEqual([])
  })

  it("missingRoots nomeia a raiz ausente", () => {
    const absent = resolve(SRC_DIR, "pasta-que-nao-existe")
    expect(missingRoots([SHARED_DIR, absent])).toEqual([absent])
  })

  it("um arquivo de rota listado em .platform-deleted deixa de ser exigido; o resto da casca, não", () => {
    const project = mkdtempSync(join(tmpdir(), "web-deleted-"))
    const shell = resolve(project, "apps", "web")
    try {
      mkdirSync(resolve(shell, "src", "_app"), { recursive: true })
      writeFileSync(
        resolve(project, ".platform-deleted"),
        "# rotas em app/[locale]\napps/web/app/layout.tsx\napps/web/src/_app\n"
      )
      const required = requiredWebRoots(shell)
      expect(required).not.toContain(resolve(shell, "app", "layout.tsx"))
      expect(required).toContain(resolve(shell, "app", "error.tsx"))
      expect(required).toContain(resolve(shell, "src", "_app"))
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  })

  it("requiredWebRoots exige o app/ da casca (Vite: src/app, Next: src/_app + app/*.tsx)", () => {
    const vite = mkdtempSync(join(tmpdir(), "web-required-"))
    try {
      mkdirSync(resolve(vite, "src", "app"), { recursive: true })
      expect(requiredWebRoots(vite).map(toPosix)).toContain(
        toPosix(resolve(vite, "src", "app"))
      )
      mkdirSync(resolve(vite, "src", "_app"), { recursive: true })
      const next = requiredWebRoots(vite).map(toPosix)
      expect(next).toContain(toPosix(resolve(vite, "src", "_app")))
      expect(next).toContain(toPosix(resolve(vite, "app", "layout.tsx")))
    } finally {
      rmSync(vite, { recursive: true, force: true })
    }
  })

  it("nenhum token de módulo sobrevive na casca do template", () => {
    const offenders = kernelSurfaceFiles().flatMap((abs) =>
      tokenOffensesIn(
        toPosix(abs).slice(
          toPosix(resolve(SRC_DIR, "..", "..", "..")).length + 1
        ),
        readFileSync(abs, "utf8")
      )
    )
    expect(offenders.sort()).toEqual([])
  })

  it("reprova cada token da lista, com arquivo e linha", () => {
    const source = [
      `import { IdentityModule } from "x"`,
      `const a = user.accessProfile`,
      `-- coluna access_profile`,
      `type T = AccessProfile`,
      `@UseGuards(PermissionsGuard)`,
      `const c = permissionCatalog`,
      `const u = uploadProfile`,
      `type U = UploadProfile`,
      `const t = auditTrail`,
      `select * from audit_trail`,
      `new AuditRegistry()`,
      `imports: [NotificationModule]`,
      `insert into notification_deliveries`,
      `imports: [TagModule]`,
      `select * from tag.tags`,
      `import "./identity.config"`,
    ].join("\n")
    expect(tokenOffensesIn("fake.ts", source)).toEqual([
      "fake.ts:1 — IdentityModule",
      "fake.ts:2 — accessProfile",
      "fake.ts:3 — access_profile",
      "fake.ts:4 — AccessProfile",
      "fake.ts:5 — PermissionsGuard",
      "fake.ts:6 — permissionCatalog",
      "fake.ts:7 — uploadProfile",
      "fake.ts:8 — UploadProfile",
      "fake.ts:9 — auditTrail",
      "fake.ts:10 — audit_trail",
      "fake.ts:11 — AuditRegistry",
      "fake.ts:12 — NotificationModule",
      "fake.ts:13 — notification_",
      "fake.ts:14 — TagModule",
      "fake.ts:15 — tag. (prefixo de schema)",
      "fake.ts:16 — identity",
    ])
  })

  it("é case-sensitive: `Identity` sozinho não casa com o token minúsculo", () => {
    expect(tokenOffensesIn("fake.ts", `const Identity = 1`)).toEqual([])
    expect(tokenOffensesIn("fake.ts", `const identity = 1`)).toEqual([
      "fake.ts:1 — identity",
    ])
  })

  it("não reprova palavra vizinha que só contém o token como prefixo alheio", () => {
    expect(tokenOffensesIn("fake.ts", `const tags = ["a"]`)).toEqual([])
    expect(tokenOffensesIn("fake.ts", `const notification = 1`)).toEqual([])
  })

  it("libera fixture de teste sob shared/test, não o resto", () => {
    expect(isScannedFile("/x/apps/api/src/shared/test/user.fixture.ts")).toBe(
      false
    )
    expect(isScannedFile("/x/apps/api/src/shared/test/render.ts")).toBe(true)
    expect(isScannedFile("/x/apps/api/src/shared/kernel/a.fixture.ts")).toBe(
      true
    )
  })
})

// RULE D (design § RULE D, AD-025): um teste de entrada só importa o barrel
// `testing/` de outra entrada quando ela está no `dependsOn` do seu
// `module.json`, e só quando a aresta mantém o grafo acíclico. Os specifiers do
// catálogo são escritos para o layout do filho (`apps/api/src/modules/<entrada>/`),
// que é onde `module add` os instala — a resolução abaixo reproduz esse layout.
// A mesma regra vive em `scripts/platform/catalog-lint.mjs`, que o copier não
// copia para o filho (`copier.yml` `_exclude`) — por isso as duas cópias. Quem
// as mantém iguais é a paridade sobre corpus fixo em
// `scripts/platform/__tests__/catalog-testing-imports.test.mjs`: mexer numa sem
// mexer na outra fica vermelho.
const CATALOG_ROOT = resolve(SRC_DIR, "..", "..", "..", "catalog")

type CatalogEntry = {
  name: string
  dir: string
  dependsOn: string[]
}

function resolvePosix(fromDir: string, specifier: string): string {
  const parts = fromDir.split("/")
  for (const segment of specifier.split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") parts.pop()
    else parts.push(segment)
  }
  return parts.join("/")
}

function testingEntryOf(childPath: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null
  const fromDir = childPath.slice(0, childPath.lastIndexOf("/"))
  const target = resolvePosix(fromDir, specifier)
  return /^modules\/([^/]+)\/testing(?:\/|$)/.exec(target)?.[1] ?? null
}

function cycleThrough(
  dependsOn: Map<string, string[]>,
  from: string,
  to: string
): string[] | null {
  const stack: { name: string; chain: string[] }[] = [
    { name: to, chain: [from, to] },
  ]
  const seen = new Set<string>()
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) break
    if (current.name === from) return current.chain
    if (seen.has(current.name)) continue
    seen.add(current.name)
    for (const next of dependsOn.get(current.name) ?? []) {
      stack.push({ name: next, chain: [...current.chain, next] })
    }
  }
  return null
}

function catalogEntries(): CatalogEntry[] {
  if (!existsSync(CATALOG_ROOT)) return []
  const entries: CatalogEntry[] = []
  for (const entry of readdirSync(CATALOG_ROOT, {
    recursive: true,
    encoding: "utf8",
  })) {
    const rel = toPosix(entry)
    if (!rel.endsWith("/module.json")) continue
    const manifest = JSON.parse(
      readFileSync(resolve(CATALOG_ROOT, rel), "utf8")
    ) as { name: string; dependsOn?: { name: string }[] }
    entries.push({
      name: manifest.name,
      dir: rel.slice(0, rel.length - "/module.json".length),
      dependsOn: (manifest.dependsOn ?? []).map((dep) => dep.name),
    })
  }
  return entries
}

// `parseImports` já enxerga `await import("…")` e `require("…")`: a mesma aresta
// de runtime que o import estático, sem cláusula `from`.
function ruleDStatementsIn(source: string): ImportStatement[] {
  return parseImports(source)
}

function ruleDOffensesIn(
  entry: CatalogEntry,
  dependsOn: Map<string, string[]>,
  relFromApi: string,
  source: string
): string[] {
  const childPath = `modules/${entry.name}/${relFromApi}`
  const offenses: string[] = []
  for (const statement of ruleDStatementsIn(source)) {
    const target = testingEntryOf(childPath, statement.specifier)
    if (target === null || target === entry.name) continue
    const where = `catalog/${entry.dir}/api/${relFromApi}:${String(statement.line)}`
    if (!entry.dependsOn.includes(target)) {
      offenses.push(`${where} → ${target}/testing fora de dependsOn`)
      continue
    }
    const cycle = cycleThrough(dependsOn, entry.name, target)
    if (cycle) {
      offenses.push(`${where} → ciclo em dependsOn: ${cycle.join(" -> ")}`)
    }
  }
  return offenses
}

function catalogRuleDOffenses(): string[] {
  const entries = catalogEntries()
  const dependsOn = new Map(
    entries.map((entry) => [entry.name, entry.dependsOn])
  )
  const offenses: string[] = []
  for (const entry of entries) {
    const apiDir = resolve(CATALOG_ROOT, entry.dir, "api")
    if (!existsSync(apiDir)) continue
    for (const file of readdirSync(apiDir, {
      recursive: true,
      encoding: "utf8",
    })) {
      const rel = toPosix(file)
      if (!rel.endsWith(".ts") && !rel.endsWith(".tsx")) continue
      const abs = resolve(apiDir, rel)
      if (!statSync(abs).isFile()) continue
      offenses.push(
        ...ruleDOffensesIn(entry, dependsOn, rel, readFileSync(abs, "utf8"))
      )
    }
  }
  return offenses.sort()
}

// Layout do filho: `module add` copia só `api/`, `web/` e `db/` da entrada
// (`scripts/platform/lib/plan.mjs`), então o `module.json` — e com ele o
// `dependsOn` — não chega lá; `catalog/` também não é copiado (`copier.yml`
// `_exclude`). A metade de RULE D que os próprios imports provam continua
// conferível no filho: nenhuma aresta `<a> → <b>/testing` pode fechar ciclo
// (AD-025). É essa varredura que roda quando não há `catalog/`.
const CHILD_ENTRY = /^modules\/([^/]+)\//

type ChildFile = { path: string; source: string }

type TestingEdge = { from: string; to: string; where: string }

function childTestingEdges(files: ChildFile[]): TestingEdge[] {
  const edges: TestingEdge[] = []
  for (const file of files) {
    const entry = CHILD_ENTRY.exec(file.path)?.[1]
    if (entry === undefined) continue
    for (const statement of ruleDStatementsIn(file.source)) {
      const target = testingEntryOf(file.path, statement.specifier)
      if (target === null || target === entry) continue
      edges.push({
        from: entry,
        to: target,
        where: `apps/api/src/${file.path}:${String(statement.line)}`,
      })
    }
  }
  return edges
}

function childRuleDOffensesIn(files: ChildFile[]): string[] {
  const edges = childTestingEdges(files)
  const graph = new Map<string, string[]>()
  for (const edge of edges) {
    graph.set(edge.from, [...(graph.get(edge.from) ?? []), edge.to])
  }
  const offenses: string[] = []
  for (const edge of edges) {
    const cycle = cycleThrough(graph, edge.from, edge.to)
    if (cycle) {
      offenses.push(`${edge.where} → ciclo em testing/: ${cycle.join(" -> ")}`)
    }
  }
  return offenses.sort()
}

function childModuleFiles(): ChildFile[] {
  const files: ChildFile[] = []
  for (const entry of readdirSync(MODULES_DIR, {
    recursive: true,
    encoding: "utf8",
  })) {
    const rel = toPosix(entry)
    if (!rel.endsWith(".ts") && !rel.endsWith(".tsx")) continue
    const abs = resolve(MODULES_DIR, rel)
    if (!statSync(abs).isFile()) continue
    files.push({ path: `modules/${rel}`, source: readFileSync(abs, "utf8") })
  }
  return files
}

// A guarda vale nos dois layouts (spec § Edge Cases): o catálogo no template,
// as entradas instaladas em `apps/api/src/modules/` no filho — que não tem
// `catalog/` e não pode falhar por causa disso.
function ruleDOffenses(): string[] {
  return existsSync(CATALOG_ROOT)
    ? catalogRuleDOffenses()
    : childRuleDOffensesIn(childModuleFiles())
}

// `catalogEntries()` devolve `[]` sem `catalog/` — no template as seis entradas
// do catálogo têm de continuar sendo exigidas, no filho o esperado é o vazio que
// a ausência do catálogo dita. Mesma função, mesmo teste, esperado do layout.
const EXPECTED_CATALOG_ENTRIES = existsSync(CATALOG_ROOT)
  ? ["attachment", "audit", "identity", "notification", "professional", "tag"]
  : []
const EXPECTED_IDENTITY_DEPENDS_ON = existsSync(CATALOG_ROOT)
  ? ["notification"]
  : undefined

describe("module-boundaries — RULE D: import de testing/ segue o dependsOn", () => {
  const identity: CatalogEntry = {
    name: "identity",
    dir: "identity/single-tenant",
    dependsOn: ["notification"],
  }
  const graph = new Map([
    ["identity", ["notification"]],
    ["notification", []],
    ["audit", ["identity"]],
  ])

  it("o catálogo do template é lido com nome, diretório e dependsOn", () => {
    const entries = catalogEntries()
    expect(entries.map((entry) => entry.name).sort()).toEqual(
      EXPECTED_CATALOG_ENTRIES
    )
    expect(
      entries.find((entry) => entry.name === "identity")?.dependsOn
    ).toEqual(EXPECTED_IDENTITY_DEPENDS_ON)
  })

  it("nenhum import de testing/ viola dependsOn ou fecha ciclo no layout presente", () => {
    expect(ruleDOffenses()).toEqual([])
  })

  it("a varredura do filho roda sobre modules/ sem exigir catalog/", () => {
    expect(childRuleDOffensesIn(childModuleFiles())).toEqual([])
  })

  it("no filho, aresta entre barrels testing/ que fecha ciclo é reprovada", () => {
    expect(
      childRuleDOffensesIn([
        {
          path: "modules/identity/__e2e__/a.e2e-spec.ts",
          source: `import { seedTag } from "../../tag/testing"\n`,
        },
        {
          path: "modules/tag/__e2e__/b.e2e-spec.ts",
          source: `const { loginAs } = await import("../../identity/testing")\n`,
        },
      ])
    ).toEqual([
      "apps/api/src/modules/identity/__e2e__/a.e2e-spec.ts:1 → ciclo em testing/: identity -> tag -> identity",
      "apps/api/src/modules/tag/__e2e__/b.e2e-spec.ts:1 → ciclo em testing/: tag -> identity -> tag",
    ])
  })

  it("no filho, aresta que não volta entre barrels testing/ passa", () => {
    expect(
      childRuleDOffensesIn([
        {
          path: "modules/identity/__e2e__/a.e2e-spec.ts",
          source: `import { findSent } from "../../notification/testing"\n`,
        },
      ])
    ).toEqual([])
  })

  it("no filho, o próprio barrel e o pacote externo não viram aresta", () => {
    expect(
      childTestingEdges([
        {
          path: "modules/identity/__e2e__/a.e2e-spec.ts",
          source: `import { seedUser } from "../testing"\nimport { Test } from "@nestjs/testing"\n`,
        },
      ])
    ).toEqual([])
  })

  it("o specifier do catálogo resolve no layout do filho", () => {
    expect(
      testingEntryOf(
        "modules/identity/__e2e__/a.e2e-spec.ts",
        "../../notification/testing"
      )
    ).toBe("notification")
    expect(
      testingEntryOf("modules/identity/__e2e__/a.e2e-spec.ts", "../testing")
    ).toBe("identity")
    expect(
      testingEntryOf(
        "modules/identity/__e2e__/a.e2e-spec.ts",
        "@nestjs/testing"
      )
    ).toBeNull()
    expect(
      testingEntryOf(
        "modules/identity/__e2e__/a.e2e-spec.ts",
        "../../notification/api/facades"
      )
    ).toBeNull()
  })

  it("reprova import de testing/ de entrada fora do dependsOn, com arquivo e linha", () => {
    const source = `import { seedTag } from "../../tag/testing"\n`
    expect(
      ruleDOffensesIn(identity, graph, "__e2e__/a.e2e-spec.ts", source)
    ).toEqual([
      "catalog/identity/single-tenant/api/__e2e__/a.e2e-spec.ts:1 → tag/testing fora de dependsOn",
    ])
  })

  it("aceita import de testing/ de entrada declarada no dependsOn", () => {
    const source = `import { findSent } from "../../notification/testing"\n`
    expect(
      ruleDOffensesIn(identity, graph, "__e2e__/a.e2e-spec.ts", source)
    ).toEqual([])
  })

  it("reprova import() dinâmico de testing/ fora do dependsOn", () => {
    const source = `it("t", async () => {\n  const { seedTag } = await import("../../tag/testing")\n})\n`
    expect(
      ruleDOffensesIn(identity, graph, "__e2e__/a.e2e-spec.ts", source)
    ).toEqual([
      "catalog/identity/single-tenant/api/__e2e__/a.e2e-spec.ts:2 → tag/testing fora de dependsOn",
    ])
  })

  it("aceita import() dinâmico de entrada declarada no dependsOn", () => {
    const source = `const { findSent } = await import("../../notification/testing")\n`
    expect(
      ruleDOffensesIn(identity, graph, "__e2e__/a.e2e-spec.ts", source)
    ).toEqual([])
  })

  it("aceita import do próprio barrel da entrada", () => {
    const source = `import { seedUser } from "../testing"\n`
    expect(
      ruleDOffensesIn(identity, graph, "__e2e__/a.e2e-spec.ts", source)
    ).toEqual([])
  })

  it("reprova a aresta que fecharia um ciclo, nomeando o ciclo (AD-025)", () => {
    const notification: CatalogEntry = {
      name: "notification",
      dir: "notification",
      dependsOn: ["identity"],
    }
    const source = `import { seedUser } from "../../identity/testing"\n`
    expect(
      ruleDOffensesIn(notification, graph, "__e2e__/a.e2e-spec.ts", source)
    ).toEqual([
      "catalog/notification/api/__e2e__/a.e2e-spec.ts:1 → ciclo em dependsOn: notification -> identity -> notification",
    ])
  })

  it("cycleThrough enxerga o ciclo indireto de três entradas", () => {
    const indirect = new Map([
      ["a", ["b"]],
      ["b", ["c"]],
      ["c", []],
    ])
    expect(cycleThrough(indirect, "c", "a")).toEqual(["c", "a", "b", "c"])
    expect(cycleThrough(indirect, "a", "b")).toBeNull()
  })
})
