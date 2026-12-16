import "reflect-metadata"

import { join } from "node:path"

import { beforeAll, describe, expect, it } from "vitest"

import { AppModule } from "../app.module"
import {
  ACCESS_REQUIREMENT,
  IS_MACHINE_TO_MACHINE_KEY,
} from "../shared/kernel/access/decorators"
import { endsWith, listFilePaths } from "../shared/test/unit/source-survey"

import type { DynamicModule, ForwardReference, Type } from "@nestjs/common"

// Constants do Nest fora do exports map — mesma razão do operation-id.spec.ts.
const PATH_METADATA = "path"
const METHOD_METADATA = "method"
const MODULE_IMPORTS = "imports"
const MODULE_CONTROLLERS = "controllers"

const SRC_DIR = join(__dirname, "..")

type RouteAccess = {
  controller: string
  handler: string
  declared: boolean
  declaredTwice: boolean
  machineWithoutPublic: boolean
}

type ModuleLike =
  | Type<unknown>
  | DynamicModule
  | ForwardReference
  | Promise<unknown>

type ModuleNode = { type: Type<unknown>; dynamic: DynamicModule | null }

function isForwardReference(value: unknown): value is ForwardReference {
  return (
    typeof value === "object" &&
    value !== null &&
    "forwardRef" in value &&
    typeof value.forwardRef === "function"
  )
}

function isDynamicModule(value: unknown): value is DynamicModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "module" in value &&
    typeof value.module === "function"
  )
}

function nodeOf(ref: ModuleLike): ModuleNode | null {
  if (typeof ref === "function") return { type: ref, dynamic: null }
  if (isForwardReference(ref)) return nodeOf(ref.forwardRef())
  if (isDynamicModule(ref)) return { type: ref.module, dynamic: ref }
  return null
}

/**
 * Todo controller alcançável de `AppModule` pelo grafo de `imports` — os
 * mesmos controllers que o `ModulesContainer` do app montado entrega ao
 * `openapi-config`, lidos pela metadata do `@Module` para a suíte unitária
 * não precisar de banco. Um controller fora de qualquer módulo não vira rota,
 * então não entra; é o teste de órfãos abaixo que o aponta.
 */
function reachableControllers(root: ModuleLike): Type<unknown>[] {
  const seen = new Set<Type<unknown>>()
  const controllers = new Set<Type<unknown>>()
  const visit = (ref: ModuleLike): void => {
    const node = nodeOf(ref)
    if (node === null) {
      throw new Error(
        "módulo assíncrono ou de forma desconhecida no grafo: o authz-coverage não o enumera"
      )
    }
    if (seen.has(node.type)) return
    seen.add(node.type)
    const declared = [
      ...((Reflect.getMetadata(MODULE_CONTROLLERS, node.type) as
        | Type<unknown>[]
        | undefined) ?? []),
      ...(node.dynamic?.controllers ?? []),
    ]
    for (const controller of declared) controllers.add(controller)
    const imports = [
      ...((Reflect.getMetadata(MODULE_IMPORTS, node.type) as
        | ModuleLike[]
        | undefined) ?? []),
      ...((node.dynamic?.imports as ModuleLike[] | undefined) ?? []),
    ]
    for (const imported of imports) visit(imported)
  }
  visit(root)
  return [...controllers]
}

function isControllerClass(value: unknown): value is Type<unknown> {
  return (
    typeof value === "function" &&
    Reflect.getMetadata(PATH_METADATA, value) !== undefined
  )
}

/**
 * Handlers de rota de um controller, subindo a cadeia de protótipos: um
 * controller que estende uma base herda as rotas dela, e `getOwnPropertyNames`
 * só no protótipo do filho as perderia. O handler da classe mais derivada
 * vence, como no runtime.
 */
function routeHandlers(controller: Type<unknown>): Map<string, object> {
  const handlers = new Map<string, object>()
  let proto: object | null = controller.prototype as object
  while (proto !== null && proto !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === "constructor" || handlers.has(name)) continue
      const descriptor = Object.getOwnPropertyDescriptor(proto, name)
      const handler: unknown = descriptor?.value
      if (typeof handler !== "function") continue
      if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue
      handlers.set(name, handler)
    }
    proto = Object.getPrototypeOf(proto) as object | null
  }
  return handlers
}

function accessOf(
  handler: object,
  controller: object
): { kind: string } | undefined {
  return (Reflect.getMetadata(ACCESS_REQUIREMENT, handler) ??
    Reflect.getMetadata(ACCESS_REQUIREMENT, controller)) as
    | { kind: string }
    | undefined
}

function routeAccessOf(controller: Type<unknown>): RouteAccess[] {
  return [...routeHandlers(controller)].map(([name, handler]) => {
    const onHandler =
      Reflect.getMetadata(ACCESS_REQUIREMENT, handler) !== undefined
    const onClass =
      Reflect.getMetadata(ACCESS_REQUIREMENT, controller) !== undefined
    const isMachine =
      Reflect.getMetadata(IS_MACHINE_TO_MACHINE_KEY, handler) === true ||
      Reflect.getMetadata(IS_MACHINE_TO_MACHINE_KEY, controller) === true
    return {
      controller: controller.name,
      handler: name,
      declared: onHandler || onClass,
      declaredTwice: onHandler && onClass,
      machineWithoutPublic:
        isMachine && accessOf(handler, controller)?.kind !== "public",
    }
  })
}

async function diskControllers(): Promise<Type<unknown>[]> {
  const found = new Set<Type<unknown>>()
  for (const file of listFilePaths(SRC_DIR, endsWith(".controller.ts"))) {
    const mod = (await import(file)) as Record<string, unknown>
    for (const exported of Object.values(mod)) {
      if (isControllerClass(exported)) found.add(exported)
    }
  }
  return [...found]
}

describe("authz-coverage — toda rota declara o requisito de acesso do kernel", () => {
  let routes: RouteAccess[] = []
  let reachable: Type<unknown>[] = []

  beforeAll(() => {
    reachable = reachableControllers(AppModule)
    routes = reachable.flatMap(routeAccessOf)
  })

  it("a enumeração alcança o controller do kernel pelo grafo do AppModule (sanidade)", () => {
    expect(routes.length).toBeGreaterThan(0)
    expect(reachable.map((controller) => controller.name)).toContain(
      "HealthController"
    )
  })

  it("nenhum controller do disco fica fora do grafo do AppModule", async () => {
    const orphans = (await diskControllers())
      .filter((controller) => !reachable.includes(controller))
      .map((controller) => controller.name)
    expect(orphans).toEqual([])
  })

  it("nenhuma rota sem declaração (@Public | @Authenticated | @RequirePermission | @RequireAnyPermission)", () => {
    const undeclared = routes.filter((r) => !r.declared)
    expect(undeclared).toEqual([])
  })

  it("exatamente um modo de acesso por rota: handler e classe não declaram os dois", () => {
    expect(routes.filter((r) => r.declaredTwice)).toEqual([])
  })

  it("@MachineToMachine só em rota @Public", () => {
    expect(routes.filter((r) => r.machineWithoutPublic)).toEqual([])
  })

  describe("prova sintética da enumeração", () => {
    const markRoute = (proto: object, name: string, method: string): void => {
      Reflect.defineMetadata(
        METHOD_METADATA,
        method,
        (proto as Record<string, object>)[name] ?? {}
      )
    }

    class Base {
      inherited(): string {
        return "inherited"
      }
    }
    markRoute(Base.prototype, "inherited", "get")

    class Child extends Base {
      own(): string {
        return "own"
      }
    }
    markRoute(Child.prototype, "own", "get")

    it("sobe a cadeia de protótipos: a rota da base entra na do filho", () => {
      expect([...routeHandlers(Child as Type<unknown>).keys()].sort()).toEqual([
        "inherited",
        "own",
      ])
    })

    it("o override do filho vence a rota da base de mesmo nome", () => {
      class Override extends Base {
        override inherited(): string {
          return "override"
        }
      }
      markRoute(Override.prototype, "inherited", "post")
      const handlers = routeHandlers(Override)
      const handler = handlers.get("inherited")
      expect(handlers.size).toBe(1)
      expect(Reflect.getMetadata(METHOD_METADATA, handler ?? {})).toBe("post")
    })

    it("alcança controller de módulo dinâmico, forwardRef e import transitivo", () => {
      class LeafController {}
      class DynamicController {}
      class RootController {}
      class Leaf {}
      class Dynamic {}
      class Root {}
      Reflect.defineMetadata(MODULE_CONTROLLERS, [LeafController], Leaf)
      Reflect.defineMetadata(MODULE_IMPORTS, [Leaf], Dynamic)
      Reflect.defineMetadata(MODULE_CONTROLLERS, [RootController], Root)
      Reflect.defineMetadata(
        MODULE_IMPORTS,
        [
          { forwardRef: () => Leaf },
          { module: Dynamic, controllers: [DynamicController] },
        ],
        Root
      )
      expect(
        reachableControllers(Root as Type<unknown>)
          .map((controller) => controller.name)
          .sort()
      ).toEqual(["DynamicController", "LeafController", "RootController"])
    })

    it("módulo de forma desconhecida no grafo reprova em vez de sumir", () => {
      class Root {}
      Reflect.defineMetadata(MODULE_IMPORTS, [Promise.resolve({})], Root)
      expect(() => reachableControllers(Root as Type<unknown>)).toThrow(
        /não o enumera/
      )
    })
  })
})
