import { afterAll, beforeAll, describe, it } from "vitest"

import { createE2eApp, withE2ePool } from "../../../shared/test/e2e/app"
import { E2E_ORIGIN } from "../../../shared/test/e2e/constants"
import { drainOutbox } from "../../../shared/test/e2e/outbox"
import { resetDb } from "../../../shared/test/int/db"
import { MAILER } from "../../notification/domain/ports/mailer"
import { DELIVERY_DISPATCHERS } from "../../notification/testing"
import {
  emails,
  fakeMailer,
  seedUser,
  TEST_PASSWORD,
  tokenFromMail,
} from "../testing"

import type { E2eApp } from "../../../shared/test/e2e/app"

const mail = emails("auth-reset-password")
const SUBJECT = "Redefinição de senha"
const NEW_PASSWORD = TEST_PASSWORD.concat("-nova")

describe("Reset de senha — substitui a senha (e2e)", () => {
  const db = withE2ePool()
  let e2e: E2eApp
  let mailer: ReturnType<typeof fakeMailer>

  beforeAll(async () => {
    await resetDb(db.pool, ["identity", "_kernel", "notification"])
    mailer = fakeMailer()
    e2e = await createE2eApp({ overrides: [[MAILER, mailer]] })
  })

  afterAll(async () => {
    await e2e.close()
  })

  function attemptLogin(email: string, password: string) {
    return e2e.http
      .post("/v1/auth/login")
      .set("Origin", E2E_ORIGIN)
      .send({ email, password, rememberMe: true })
  }

  it("forgot → token do e-mail → reset: a senha antiga dá 401 e a nova dá 200", async () => {
    const email = mail("replaced")
    await seedUser(e2e.app, db.pool, {
      email,
      password: TEST_PASSWORD,
      name: "Reset Replaced",
    })

    await e2e.http
      .post("/v1/auth/forgot-password")
      .set("Origin", E2E_ORIGIN)
      .send({ email })
      .expect(202)

    await drainOutbox(e2e.app, {
      dispatchers: DELIVERY_DISPATCHERS(e2e.app),
      until: () =>
        mailer.sent.find(
          (message) => message.to === email && message.subject === SUBJECT
        ),
    })
    const token = tokenFromMail(mailer, email, { subject: SUBJECT })

    await e2e.http
      .post("/v1/auth/reset-password")
      .set("Origin", E2E_ORIGIN)
      .send({ token, password: NEW_PASSWORD })
      .expect(204)

    await attemptLogin(email, TEST_PASSWORD).expect(401)
    await attemptLogin(email, NEW_PASSWORD).expect(200)
  })
})
