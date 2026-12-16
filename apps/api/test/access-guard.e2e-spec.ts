import { Controller, Get, Module, VERSION_NEUTRAL } from "@nestjs/common"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { createE2eApp } from "../src/shared/test/e2e/app"

import type { E2eApp } from "../src/shared/test/e2e/app"

// Rota de fixture SEM decorator de acesso: o único jeito de ela responder 403
// access-policy-missing (e não 200) é o AccessGuard estar registrado como
// APP_GUARD no kernel. Tirar o APP_GUARD faz este spec falhar.
@Controller({ path: "__access-fixture", version: VERSION_NEUTRAL })
class UndeclaredFixtureController {
  @Get()
  read(): { ok: true } {
    return { ok: true }
  }
}

@Module({ controllers: [UndeclaredFixtureController] })
class UndeclaredFixtureModule {}

describe("AccessGuard como APP_GUARD (e2e)", () => {
  let e2e: E2eApp

  beforeAll(async () => {
    e2e = await createE2eApp({ extraModules: [UndeclaredFixtureModule] })
  })

  afterAll(async () => {
    await e2e.close()
  })

  it("rota sem declaração de acesso responde 403 access-policy-missing", async () => {
    const res = await e2e.http.get("/__access-fixture")
    expect(res.status).toBe(403)
    expect(res.body).toMatchObject({
      type: "https://errors.example.com/access-policy-missing",
    })
  })
})
