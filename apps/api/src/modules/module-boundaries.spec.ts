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
import { dirname, join, resolve, sep } from "node:path"

import { describe, expect, it } from "vitest"

const MODULES_DIR = __dirname
const SRC_DIR = resolve(MODULES_DIR, "..")
const SHARED_DIR = resolve(SRC_DIR, "shared")
const KERNEL_PREFIX = resolve(SRC_DIR, "shared", "kernel") + sep

const ROOT_CONNECTION = resolve(
  SRC_DIR,
  "shared",
  "infra",
  "database",
  "drizzle.provider.ts"
)
const ROOT_CONNECTION_TEXT =
  /(?:^|\/)shared\/infra\/database\/drizzle\.provider(?:\.[jt]s)?$/
const EXECUTOR_TYPE = "DrizzleExecutor"

const LAYERS = new Set(["api", "application", "domain", "infrastructure"])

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
const SAME_MODULE_ALLOWLIST = new Set<string>([])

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
// suporte de teste.
function isProductionFile(entry: string): boolean {
  return (
    entry.endsWith(".ts") &&
    !entry.endsWith(".spec.ts") &&
    !entry.endsWith(".int-spec.ts") &&
    !entry.endsWith(".e2e-spec.ts") &&
    !entry.includes("/testing/")
  )
}

function resolveTarget(importerAbs: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null
  const base = resolve(dirname(importerAbs), specifier)
  if (existsSync(`${base}.ts`)) return `${base}.ts`
  if (existsSync(resolve(base, "index.ts"))) return resolve(base, "index.ts")
  return null
}

type ImportStatement = {
  line: number
  clause: string
  specifier: string
}

const IMPORT_STATEMENT =
  /\b(?:import|export)\s+([^"';]*?)\s*from\s*["']([^"']+)["']/g

function importStatementsIn(source: string): ImportStatement[] {
  const statements: ImportStatement[] = []
  for (const match of source.matchAll(IMPORT_STATEMENT)) {
    statements.push({
      line: source.slice(0, match.index).split("\n").length,
      clause: match[1] ?? "",
      specifier: match[2] ?? "",
    })
  }
  return statements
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

function pointsToRootConnection(
  importerAbs: string,
  specifier: string
): boolean {
  return (
    resolveTarget(importerAbs, specifier) === ROOT_CONNECTION ||
    ROOT_CONNECTION_TEXT.test(specifier)
  )
}

// Só `DrizzleExecutor` type-only escapa: é o tipo que `getExecutor()` devolve e
// o `import type` some na compilação. Qualquer binding de valor (DRIZZLE,
// PG_POOL) cria aresta de runtime para o módulo que abre o pool — a causa do
// deadlock. Sem allowlist: nenhum módulo tem motivo para a conexão raiz.
function rootConnectionOffenses(
  rel: string,
  importerAbs: string,
  source: string
): string[] {
  const offenses: string[] = []
  for (const statement of importStatementsIn(source)) {
    if (!pointsToRootConnection(importerAbs, statement.specifier)) continue
    const refused = bindingsIn(statement.clause).filter(
      (binding) => !(binding.typeOnly && binding.name === EXECUTOR_TYPE)
    )
    if (refused.length === 0) continue
    offenses.push(
      `módulo importa a conexão raiz: ${rel}:${statement.line} — ${refused
        .map((binding) => binding.name)
        .join(", ")}`
    )
  }
  return offenses
}

function layerOf(relPath: string): string {
  const segment = relPath.split("/")[1] ?? ""
  return LAYERS.has(segment) ? segment : "root"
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

function collectEdges(): Edge[] {
  const edges: Edge[] = []
  for (const rel of productionFiles()) {
    const abs = resolve(MODULES_DIR, rel)
    const source = readFileSync(abs, "utf8")
    for (const statement of importStatementsIn(source)) {
      const target = resolveTarget(abs, statement.specifier)
      if (!target) continue
      edges.push({
        importer: rel,
        target: toPosix(target),
        importerModule: rel.split("/")[0] ?? "",
        importerLayer: layerOf(rel),
      })
    }
  }
  return edges
}

function violationOf(edge: Edge): string | null {
  const targetAbs = edge.target
  const inModules = targetAbs.startsWith(toPosix(MODULES_DIR) + "/")
  const pair = inModules
    ? `${edge.importer} -> ${targetAbs.slice(toPosix(MODULES_DIR).length + 1)}`
    : `${edge.importer} -> ${targetAbs}`

  if (edge.importerLayer === "domain") {
    const sameDomain =
      inModules && pair.includes(` -> ${edge.importerModule}/domain/`)
    const kernel = targetAbs.startsWith(toPosix(KERNEL_PREFIX))
    if (sameDomain || kernel || SAME_MODULE_ALLOWLIST.has(pair)) return null
    return `domain importa fora de domain/kernel: ${pair}`
  }

  if (!inModules) return null

  const targetRel = targetAbs.slice(toPosix(MODULES_DIR).length + 1)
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
    return null
  }

  if (targetRel.includes("/api/facades/") || targetRel.includes("/api/events/"))
    return null
  if (targetRel.endsWith(".module.ts")) return null
  if (CROSS_MODULE_ALLOWLIST.has(pair)) return null
  return `cross-module fora de api/facades: ${pair}`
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
    const offenders = collectEdges()
      .map(violationOf)
      .filter((v): v is string => v !== null)
    expect([...new Set(offenders)].sort()).toEqual([])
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

  it("allowlist cross-module sem entrada morta", () => {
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
    expect(importStatementsIn(source).map((s) => s.specifier)).toEqual([
      "./a",
      "../b",
      "src/shared/c",
      "@workspace/d",
    ])
  })

  it("enxerga import multi-linha e reporta a linha de abertura", () => {
    const source = ["", "import {", "  A,", "  B,", "} from './ab'"].join("\n")
    expect(importStatementsIn(source)).toEqual([
      { line: 2, clause: "{\n  A,\n  B,\n}", specifier: "./ab" },
    ])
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
    const offenders = productionFiles().flatMap((rel) => {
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

  it("não confunde import de outro alvo com a conexão raiz", () => {
    expect(
      offensesOf(`import { DRIZZLE } from "./drizzle-fake.helper"`)
    ).toEqual([])
  })
})

// RULE A (design C-GUARD-API): o kernel não conhece produto — nenhum arquivo de
// produção em shared/** importa modules/**. `import type` conta como import: o
// tipo de produto some na compilação, mas a dependência de design fica.
const MODULES_SPECIFIER = /(?:^|\/)src\/modules\//

function sharedOffenses(
  rel: string,
  importerAbs: string,
  source: string
): string[] {
  const modulesPrefix = toPosix(MODULES_DIR) + "/"
  const offenses: string[] = []
  for (const statement of importStatementsIn(source)) {
    const resolved = resolveTarget(importerAbs, statement.specifier)
    const target = resolved ? toPosix(resolved) : null
    if (target?.startsWith(modulesPrefix)) {
      offenses.push(
        `shared importa modules: ${rel} -> ${target.slice(modulesPrefix.length)}`
      )
      continue
    }
    if (
      !statement.specifier.startsWith(".") &&
      MODULES_SPECIFIER.test(statement.specifier)
    ) {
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
      `import { LoggerFactory } from "../observability/logger.factory"`,
    ].join("\n")
    expect(offensesOf(source)).toEqual([])
  })
})

// RULE C (design § 2.4): o vocabulário do kernel não conhece módulo. Nenhum
// token de identity/attachment/audit/notification/tag sobrevive na casca do
// template — nem em código, nem em comentário, nem em string. Cada token some
// junto com a entrada que o define; reencontrá-lo aqui significa que a entrada
// vazou de volta pro kernel.
const FORBIDDEN_TOKENS: readonly { label: string; pattern: RegExp }[] = [
  { label: "identity", pattern: /identity/ },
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
  { label: "notification_", pattern: /notification_/ },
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
// teste: existe para simular a entrada que não está instalada. (2) O harness
// de truncamento (test-db.ts): precisa do schema de cada entry instalada para
// truncar suas tabelas entre testes. A dispensa é ganha linha a linha — some o
// último token de módulo de test-db.ts e a entrada aqui vira allow-list morta
// (é o que o caso "a allowlist de test-db.ts é ganha" cobra).
const TOKEN_ALLOWLIST =
  /(?:^|\/)shared\/test\/.*\.fixture\.ts$|(?:^|\/)apps\/api\/test\/setup\/test-db\.ts$/

function isScannedFile(path: string): boolean {
  return (
    (path.endsWith(".ts") || path.endsWith(".tsx")) &&
    !TOKEN_ALLOWLIST.test(toPosix(path))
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

  it("a allowlist de test-db.ts é ganha: ele ainda ofende e por isso sai da varredura", () => {
    const testDbPath = resolve(SRC_DIR, "..", "test", "setup", "test-db.ts")
    const rel = toPosix(testDbPath).slice(
      toPosix(resolve(SRC_DIR, "..", "..", "..")).length + 1
    )
    expect(tokenOffensesIn(rel, readFileSync(testDbPath, "utf8"))).not.toEqual(
      []
    )
    expect(kernelSurfaceFiles().map(toPosix)).not.toContain(toPosix(testDbPath))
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

// `await import("…")` cria a mesma aresta em runtime que o import estático e
// não tem cláusula `from` — sem esta forma, RULE D é contornável escrevendo o
// import do barrel alheio como chamada. Só RULE D a usa: as regras de binding
// (A, B) inspecionam a cláusula, que a forma dinâmica não tem.
const DYNAMIC_IMPORT = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g

function ruleDStatementsIn(source: string): ImportStatement[] {
  const statements = importStatementsIn(source)
  for (const match of source.matchAll(DYNAMIC_IMPORT)) {
    statements.push({
      line: source.slice(0, match.index).split("\n").length,
      clause: "",
      specifier: match[1] ?? "",
    })
  }
  return statements.sort((a, b) => a.line - b.line)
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
