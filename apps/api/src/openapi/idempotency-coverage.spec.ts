import "reflect-metadata"

import { existsSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"

import { beforeAll, describe, expect, it } from "vitest"

import {
  IDEMPOTENT_METADATA,
  NOT_IDEMPOTENT_METADATA,
} from "../shared/kernel/idempotency/idempotent.decorator"
import { endsWith, listFilePaths } from "../shared/test/unit/source-survey"

// Constants do Nest fora do exports map — mesma razão do authz-coverage.spec.ts.
const PATH_METADATA = "path"
const METHOD_METADATA = "method"
const REQUEST_METHOD_GET = 0
const REQUEST_METHOD_HEAD = 5
const REQUEST_METHOD_OPTIONS = 6
const READ_METHODS = [
  REQUEST_METHOD_GET,
  REQUEST_METHOD_HEAD,
  REQUEST_METHOD_OPTIONS,
]

const SRC_DIR = join(__dirname, "..")

const LOCK_PATH = join(SRC_DIR, "..", "..", "..", ".platform-modules.lock")

type RouteDecision = {
  route: string
  moduleName: string | null
  method: number
  idempotent: boolean
  notIdempotent: boolean
}

// Módulos instalados do catálogo (chave do lock = pasta em `modules/`).
function readLockedModules(): Set<string> {
  if (!existsSync(LOCK_PATH)) return new Set()
  const data: unknown = JSON.parse(readFileSync(LOCK_PATH, "utf8"))
  const modules =
    typeof data === "object" && data !== null
      ? (data as Record<string, unknown>).modules
      : undefined
  return typeof modules === "object" && modules !== null
    ? new Set(Object.keys(modules))
    : new Set()
}

function moduleOf(rel: string): string | null {
  const [root, name] = rel.split(sep)
  return root === "modules" && name !== undefined ? name : null
}

function isControllerClass(value: unknown): value is new () => object {
  return (
    typeof value === "function" &&
    Reflect.getMetadata(PATH_METADATA, value) !== undefined
  )
}

async function collectRoutes(): Promise<RouteDecision[]> {
  const routes: RouteDecision[] = []
  for (const file of listFilePaths(SRC_DIR, endsWith(".controller.ts"))) {
    const mod = (await import(file)) as Record<string, unknown>
    const rel = relative(SRC_DIR, file)
    for (const exported of Object.values(mod)) {
      if (!isControllerClass(exported)) continue
      const proto = exported.prototype as Record<string, unknown>
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name]
        if (typeof handler !== "function") continue
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
          | number
          | undefined
        if (method === undefined) continue
        routes.push({
          route: `${rel}#${exported.name}.${name}`,
          moduleName: moduleOf(rel),
          method,
          idempotent:
            Reflect.getMetadata(IDEMPOTENT_METADATA, handler) !== undefined,
          notIdempotent:
            Reflect.getMetadata(NOT_IDEMPOTENT_METADATA, handler) !== undefined,
        })
      }
    }
  }
  return routes
}

// Regra de compatibilidade: módulo instalado do catálogo (listado no
// `.platform-modules.lock`) em que NENHUMA rota declara `@Idempotent` nem
// `@NotIdempotent` é anterior à regra e fica isento. Basta uma rota declarar
// um dos dois para todas as rotas mutáveis dele passarem a ser checadas.
// Módulo de produto (fora do lock) e kernel são sempre checados.
function checkedRoutes(routes: RouteDecision[]): RouteDecision[] {
  const locked = readLockedModules()
  const declaring = new Set(
    routes
      .filter((r) => r.idempotent || r.notIdempotent)
      .map((r) => r.moduleName)
  )
  return routes.filter(
    (r) =>
      !READ_METHODS.includes(r.method) &&
      !(
        r.moduleName !== null &&
        locked.has(r.moduleName) &&
        !declaring.has(r.moduleName)
      )
  )
}

describe("idempotency-coverage — decisão explícita em toda rota mutável", () => {
  let routes: RouteDecision[] = []

  beforeAll(async () => {
    routes = await collectRoutes()
  })

  it("varre os controllers (sanidade do glob)", () => {
    expect(routes.length).toBeGreaterThan(0)
  })

  it("nenhuma rota de leitura (GET/HEAD/OPTIONS) é @Idempotent", () => {
    const reads = routes.filter(
      (r) => READ_METHODS.includes(r.method) && r.idempotent
    )
    expect(reads.map((r) => r.route)).toEqual([])
  })

  it("nenhuma rota declara @Idempotent e @NotIdempotent juntos", () => {
    const both = routes.filter((r) => r.idempotent && r.notIdempotent)
    expect(both.map((r) => r.route)).toEqual([])
  })

  it("toda rota POST/PUT/PATCH/DELETE declara @Idempotent ou @NotIdempotent", () => {
    const offenders = checkedRoutes(routes).filter(
      (r) => !r.idempotent && !r.notIdempotent
    )
    expect(offenders.map((r) => r.route)).toEqual([])
  })
})
