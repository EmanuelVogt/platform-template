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

const EMAIL = "login-cookie@example.com"

const db = withE2ePool()

describe("Login — cookie de sessão (e2e)", () => {
  let e2e: E2eApp

  beforeAll(async () => {
    await resetDb(db.pool, ["identity", "_kernel"])
    e2e = await createE2eApp()
    await seedUser(e2e.app, db.pool, {
      email: EMAIL,
      name: "Login Cookie",
      password: TEST_PASSWORD,
    })
  })

  afterAll(async () => {
    await e2e.close()
  })

  it("login retorna 200 com user e Set-Cookie __Host- httpOnly SameSite", async () => {
    const res = await e2e.http
      .post("/v1/auth/login")
      .set("Origin", E2E_ORIGIN)
      .send({ email: EMAIL, password: TEST_PASSWORD, rememberMe: true })
      .expect(200)

    expect(res.body.user.email).toBe(EMAIL)
    expect(res.body.user.id).toBeDefined()

    const cookie = cookieHeader(res)[0]
    // e2e-env usa COOKIE_NAME=app_session (sem prefixo __Host-, que exige Secure).
    expect(cookie).toContain("app_session=")
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    expect(cookie).toMatch(/Path=\//i)
    expect(cookie).not.toMatch(/Domain=/i)
    // Secure depende de COOKIE_SECURE (false no e2e-env); não asserido aqui.
  })
})

describe("Login — throttle que não tranca o dono (e2e)", () => {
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
            LOGIN_ACCOUNT_IP_MAX_FAILURES: "3",
            LOGIN_IP_MAX_FAILURES: "8",
            LOGIN_ACCOUNT_MAX_FAILURES: "6",
          }),
        ],
      ],
      // TRUST_PROXY_HOPS é 0 por padrão; sem confiar em um hop o teste não
      // conseguiria variar o IP de origem, que é o ponto dos casos.
      beforeInit: (app) => {
        app.getHttpAdapter().getInstance().set("trust proxy", 1)
      },
    })
  })

  afterAll(async () => {
    await e2e.close()
  })

  const login = (email: string, password: string, ip: string) =>
    e2e.http
      .post("/v1/auth/login")
      .set("Origin", E2E_ORIGIN)
      .set("X-Forwarded-For", ip)
      .send({ email, password, rememberMe: false })

  const owner = async (email: string) => {
    await seedUser(e2e.app, db.pool, {
      email,
      name: "Owner",
      password: TEST_PASSWORD,
    })
    return email
  }

  it("falhas de um IP atacante não trancam o dono em outro IP", async () => {
    const email = await owner("throttle-owner@example.com")
    for (let i = 0; i < 3; i++) {
      await login(email, "senha-errada", "203.0.113.1").expect(401)
    }

    // O atacante esgotou o próprio par IP+conta: nem a senha certa passa dali…
    await login(email, TEST_PASSWORD, "203.0.113.1").expect(401)
    // …mas o dono, de outro IP, entra.
    await login(email, TEST_PASSWORD, "198.51.100.1").expect(200)
  })

  it("força bruta de um IP só é barrada com 401 igual ao de senha errada", async () => {
    const email = await owner("throttle-brute@example.com")
    const wrong = await login(email, "senha-errada", "203.0.113.2").expect(401)
    for (let i = 0; i < 2; i++) {
      await login(email, "senha-errada", "203.0.113.2").expect(401)
    }
    const throttled = await login(email, "senha-errada", "203.0.113.2")

    expect(throttled.status).toBe(401)
    expect(throttled.headers["retry-after"]).toBeUndefined()
    expect(throttled.body.type).toBe(wrong.body.type)
    expect(throttled.body.detail).toBe(wrong.body.detail)
  })

  it("pulverização de um IP por várias contas esgota o IP, não as contas", async () => {
    const email = await owner("throttle-spray@example.com")
    for (let i = 0; i < 8; i++) {
      await login(`spray-${i}@example.com`, "x", "203.0.113.3").expect(401)
    }
    await login(email, TEST_PASSWORD, "203.0.113.3").expect(401)
    await login(email, TEST_PASSWORD, "198.51.100.3").expect(200)
  })

  it("sucesso zera o contador IP+conta", async () => {
    const email = await owner("throttle-reset@example.com")
    const ip = "203.0.113.4"
    for (let round = 0; round < 2; round++) {
      await login(email, "senha-errada", ip).expect(401)
      await login(email, "senha-errada", ip).expect(401)
      // Sem o reset, a 4ª tentativa (a 1ª da segunda rodada + 2 falhas + esta)
      // estouraria o teto de 3.
      await login(email, TEST_PASSWORD, ip).expect(200)
    }
  })

  it("teto global da conta (muitos IPs) barra até a senha certa, sem 429", async () => {
    const email = await owner("throttle-ceiling@example.com")
    for (let i = 0; i < 6; i++) {
      await login(email, "senha-errada", `192.0.2.${10 + i}`).expect(401)
    }
    const blocked = await login(email, TEST_PASSWORD, "192.0.2.99")

    expect(blocked.status).toBe(401)
    expect(blocked.headers["retry-after"]).toBeUndefined()
  })
})
