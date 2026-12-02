import { existsSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { ROUTE_ACCESS } from "./route-access"
import { ROUTES } from "./routes"

describe("ROUTE_ACCESS", () => {
  it("cobre toda entrada de ROUTES com uma linha de acesso", () => {
    for (const path of Object.values(ROUTES)) {
      expect(ROUTE_ACCESS[path], `rota sem ROUTE_ACCESS: ${path}`).toBeDefined()
    }
  })

  it("HOME e INICIO têm page.tsx em app/ (LOGIN vem do módulo de identidade)", () => {
    const appDir = path.resolve(import.meta.dirname, "../../../app")
    for (const route of [ROUTES.HOME, ROUTES.INICIO]) {
      const file = path.join(appDir, route, "page.tsx")
      expect(existsSync(file), `rota sem page.tsx: ${route}`).toBe(true)
    }
  })

  it("toda linha kind: permission carrega key", () => {
    const withoutKey = Object.entries(ROUTE_ACCESS)
      .filter(([, access]) => access.kind === "permission" && !access.key)
      .map(([path]) => path)

    expect(withoutKey).toEqual([])
  })
})
