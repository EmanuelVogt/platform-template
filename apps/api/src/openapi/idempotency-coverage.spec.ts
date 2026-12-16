import "reflect-metadata"

import { join, relative } from "node:path"

import { beforeAll, describe, expect, it } from "vitest"

import { IDEMPOTENT_METADATA } from "../shared/kernel/idempotency/idempotent.decorator"
import { endsWith, listFilePaths } from "../shared/test/unit/source-survey"

// Constants do Nest fora do exports map — mesma razão do authz-coverage.spec.ts.
const PATH_METADATA = "path"
const METHOD_METADATA = "method"
const REQUEST_METHOD_GET = 0
const REQUEST_METHOD_HEAD = 5
const REQUEST_METHOD_OPTIONS = 6

const SRC_DIR = join(__dirname, "..")

type IdempotentRoute = { route: string; method: number }

function isControllerClass(value: unknown): value is new () => object {
  return (
    typeof value === "function" &&
    Reflect.getMetadata(PATH_METADATA, value) !== undefined
  )
}

async function collectIdempotentRoutes(): Promise<IdempotentRoute[]> {
  const routes: IdempotentRoute[] = []
  for (const file of listFilePaths(SRC_DIR, endsWith(".controller.ts"))) {
    const mod = (await import(file)) as Record<string, unknown>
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
        if (Reflect.getMetadata(IDEMPOTENT_METADATA, handler) === undefined)
          continue
        routes.push({
          route: `${relative(SRC_DIR, file)}#${exported.name}.${name}`,
          method,
        })
      }
    }
  }
  return routes
}

describe("idempotency-coverage — @Idempotent só em rota que muda estado", () => {
  let routes: IdempotentRoute[] = []

  beforeAll(async () => {
    routes = await collectIdempotentRoutes()
  })

  it("nenhuma rota de leitura (GET/HEAD/OPTIONS) é @Idempotent", () => {
    const reads = routes.filter((r) =>
      [
        REQUEST_METHOD_GET,
        REQUEST_METHOD_HEAD,
        REQUEST_METHOD_OPTIONS,
      ].includes(r.method)
    )
    expect(reads).toEqual([])
  })
})
