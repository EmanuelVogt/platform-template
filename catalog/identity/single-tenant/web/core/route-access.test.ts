import { describe, expect, it } from "vitest"

import { resolveAccess } from "./resolve-access"
import { identityRouteAccess } from "./route-access"
import { makeCurrentUser } from "./session.fixture"

const ROUTES = { HOME: "/", LOGIN: "/acesso", INICIO: "/painel" }
const access = identityRouteAccess(ROUTES)

describe("identityRouteAccess", () => {
  it("chaveia pelos paths do app, não por literais da entrada", () => {
    expect(Object.keys(access).sort()).toEqual(["/", "/acesso", "/painel"])
    expect(access[ROUTES.HOME]).toEqual({ kind: "public" })
    expect(access[ROUTES.LOGIN]).toEqual({ kind: "public" })
    expect(access[ROUTES.INICIO]).toEqual({ kind: "authenticated" })
  })

  it("visitante entra no login e é barrado da rota autenticada", () => {
    expect(resolveAccess(null, access[ROUTES.LOGIN]!)).toBe("allow")
    expect(resolveAccess(null, access[ROUTES.INICIO]!)).toBe("anon")
  })

  it("logado sem permissão alguma ainda alcança o início", () => {
    const user = makeCurrentUser({ accessProfile: "admin", permissions: [] })

    expect(resolveAccess(user, access[ROUTES.INICIO]!)).toBe("allow")
  })
})
