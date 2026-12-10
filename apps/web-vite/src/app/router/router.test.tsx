import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vitest"

import { createAppRouter, router } from "./router"

// O slot de rotas é do produto: estes testes afirmam só a árvore do kernel.
vi.mock("./product-routes", () => ({ productRoutes: [] }))

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

describe("routeTree", () => {
  it("registra a raiz, o layout da área logada e o início — sem login", () => {
    expect(Object.keys(router.routesById).sort()).toEqual([
      "/",
      "/authenticated",
      "/authenticated/inicio",
      "__root__",
    ])
  })

  it("toda rota da árvore declara staticData.access — todas as do kernel", () => {
    const kinds = Object.values(router.routesById).map(
      (route) => route.options.staticData.access.kind
    )
    expect(
      kinds.every((kind) =>
        ["public", "authenticated", "permission"].includes(kind)
      )
    ).toBe(true)
  })
})

describe("createAppRouter", () => {
  it("serializa arrays de string como CSV na query", () => {
    const client = makeClient()
    const appRouter = createAppRouter({ queryClient: client })
    expect(appRouter.options.stringifySearch({ layers: ["a", "b"] })).toBe(
      "?layers=a%2Cb"
    )
  })

  it("serializa arrays mistos como JSON", () => {
    const client = makeClient()
    const appRouter = createAppRouter({ queryClient: client })
    expect(appRouter.options.stringifySearch({ layers: ["a", 1] })).toBe(
      "?layers=%5B%22a%22%2C1%5D"
    )
  })

  it("serializa valores não-array como JSON", () => {
    const client = makeClient()
    const appRouter = createAppRouter({ queryClient: client })
    expect(appRouter.options.stringifySearch({ n: 1 })).toBe("?n=1")
  })
})
