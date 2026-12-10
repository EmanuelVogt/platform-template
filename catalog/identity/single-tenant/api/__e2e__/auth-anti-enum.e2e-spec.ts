import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { InMemoryRateLimiter } from "../../../shared/kernel/rate-limit/in-memory-rate-limiter"
import { RATE_LIMITER } from "../../../shared/kernel/rate-limit/rate-limiter.port"
import { createE2eApp, withE2ePool } from "../../../shared/test/e2e/app"
import { E2E_ORIGIN } from "../../../shared/test/e2e/constants"
import { cookieHeader } from "../../../shared/test/e2e/http"
import { resetDb } from "../../../shared/test/int/db"
import { IDENTITY_CONFIG, parseIdentityConfig } from "../identity.config"
import { seedUser, TEST_PASSWORD } from "../testing"

import type { E2eApp } from "../../../shared/test/e2e/app"
import type { IdentityConfig } from "../identity.config"

const EXISTING = "anti-enum-existe@example.com"

const db = withE2ePool()

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function bodyShape(body: Record<string, unknown>) {
  // remove o que PODE variar (correlationId/instance); o resto deve ser
  // byte-idêntico entre os caminhos de falha (anti-enumeração).
  const { correlationId: _c, instance: _i, ...rest } = body
  return rest
}

describe("Login — anti-enumeração byte-idêntica (e2e)", () => {
  let e2e: E2eApp

  beforeAll(async () => {
    await resetDb(db.pool, ["identity", "_kernel"])
    e2e = await createE2eApp()
    await seedUser(e2e.app, db.pool, {
      email: EXISTING,
      name: "Existe",
      password: TEST_PASSWORD,
    })
  })

  afterAll(async () => {
    await e2e.close()
  })

  it("inexistente e senha-errada produzem corpo byte-idêntico (401)", async () => {
    const inexistente = await e2e.http
      .post("/v1/auth/login")
      .set("Origin", E2E_ORIGIN)
      .send({
        email: "nao-existe@example.com",
        password: "qualquer-coisa",
        rememberMe: true,
      })
      .expect(401)

    const senhaErrada = await e2e.http
      .post("/v1/auth/login")
      .set("Origin", E2E_ORIGIN)
      .send({ email: EXISTING, password: "errada-errada", rememberMe: true })
      .expect(401)

    expect(bodyShape(inexistente.body)).toEqual(bodyShape(senhaErrada.body))
    expect(inexistente.body.status).toBe(401)
    expect(typeof inexistente.body.type).toBe("string")
    // nenhum corpo pode vazar o estado real da conta:
    expect(JSON.stringify(inexistente.body)).not.toMatch(/lock|verif|exist/i)
  })

  it("não vaza token de sessão em login falho", async () => {
    // O nome vem da config com que o app e2e sobe (COOKIE_NAME=app_session,
    // sem __Host-); um literal velho tornaria a asserção incapaz de falhar.
    const { COOKIE_NAME } = e2e.app.get<IdentityConfig>(IDENTITY_CONFIG)
    const sessionToken = new RegExp(
      `${escapeRegExp(COOKIE_NAME)}=[A-Za-z0-9_-]{20,}`
    )

    // controle positivo: o mesmo matcher casa o Set-Cookie de um login válido.
    const ok = await e2e.http
      .post("/v1/auth/login")
      .set("Origin", E2E_ORIGIN)
      .send({ email: EXISTING, password: TEST_PASSWORD, rememberMe: true })
      .expect(200)
    expect(cookieHeader(ok).join(";")).toMatch(sessionToken)

    const res = await e2e.http
      .post("/v1/auth/login")
      .set("Origin", E2E_ORIGIN)
      .send({ email: EXISTING, password: "errada", rememberMe: true })
      .expect(401)
    expect(cookieHeader(res).join(";")).not.toMatch(sessionToken)
  })
})

describe("Login — teto da conta não distingue e-mail (e2e)", () => {
  let e2e: E2eApp

  beforeAll(async () => {
    await resetDb(db.pool, ["identity", "_kernel"])
    e2e = await createE2eApp({
      rateLimiter: "real",
      overrides: [
        [RATE_LIMITER, new InMemoryRateLimiter()],
        [
          IDENTITY_CONFIG,
          parseIdentityConfig({
            ...process.env,
            LOGIN_ACCOUNT_IP_MAX_FAILURES: "100",
            LOGIN_IP_MAX_FAILURES: "100",
            LOGIN_ACCOUNT_MAX_FAILURES: "5",
          }),
        ],
      ],
    })
    await seedUser(e2e.app, db.pool, {
      email: EXISTING,
      name: "Existe",
      password: TEST_PASSWORD,
    })
  })

  afterAll(async () => {
    await e2e.close()
  })

  async function exhaust(email: string) {
    const attempt = () =>
      e2e.http
        .post("/v1/auth/login")
        .set("Origin", E2E_ORIGIN)
        .send({ email, password: "senha-errada", rememberMe: false })

    let last = await attempt()
    for (let i = 0; i < 5; i++) {
      last = await attempt()
    }
    return last
  }

  it("estourar o teto de um e-mail inexistente devolve o MESMO 401 de um existente", async () => {
    const existente = await exhaust(EXISTING)
    const inexistente = await exhaust("nao-existe-nunca@example.com")

    expect(existente.status).toBe(401)
    expect(inexistente.status).toBe(401)
    expect(bodyShape(inexistente.body)).toEqual(bodyShape(existente.body))
    expect(inexistente.headers["retry-after"]).toBeUndefined()
    expect(existente.headers["retry-after"]).toBeUndefined()
    expect(JSON.stringify(inexistente.body)).not.toMatch(/lock|verif|exist/i)
  })
})
