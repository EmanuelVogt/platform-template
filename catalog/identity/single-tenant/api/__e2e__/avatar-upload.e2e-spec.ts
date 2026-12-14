import { Global, Module } from "@nestjs/common"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import {
  PROFILE_IMAGE_STORE,
  type ProfileImageUpload,
} from "../../../shared/kernel/profile-image/profile-image-store.port"
import { createE2eApp, withE2ePool } from "../../../shared/test/e2e/app"
import { E2E_ORIGIN } from "../../../shared/test/e2e/constants"
import { resetDb } from "../../../shared/test/int/db"
import { loginAs, seedUser, TEST_PASSWORD } from "../testing"

import type { E2eApp } from "../../../shared/test/e2e/app"

const EMAIL = "avatar-upload-e2e@example.com"

const uploads: ProfileImageUpload[] = []

const capturingStore = {
  upload: (image: ProfileImageUpload) => {
    uploads.push(image)
    return Promise.resolve({ id: "01JXAVATAR0000000000000000" })
  },
  delete: () => Promise.resolve(),
  exists: () => Promise.resolve(true),
}

@Global()
@Module({
  providers: [{ provide: PROFILE_IMAGE_STORE, useValue: capturingStore }],
  exports: [PROFILE_IMAGE_STORE],
})
class CapturingProfileImageModule {}

describe("Avatar upload — POST /v1/auth/avatar (e2e)", () => {
  const db = withE2ePool()
  let e2e: E2eApp

  beforeAll(async () => {
    e2e = await createE2eApp({
      extraModules: [CapturingProfileImageModule],
      overrides: [[PROFILE_IMAGE_STORE, capturingStore]],
    })
  })

  afterAll(async () => {
    await e2e.close()
  })

  beforeEach(async () => {
    uploads.length = 0
    await resetDb(db.pool, ["identity", "_kernel"])
    await seedUser(e2e.app, db.pool, {
      email: EMAIL,
      name: "Avatar E2E",
      password: TEST_PASSWORD,
    })
  })

  it.each(["ação.png", "foto.png", "日本語.png"])(
    "encaminha o nome %s ao store sem corromper a codificação",
    async (filename) => {
      const cookies = await loginAs(e2e.http, EMAIL)

      await e2e.http
        .post("/v1/auth/avatar")
        .set("Origin", E2E_ORIGIN)
        .set("Cookie", cookies)
        .attach("file", Buffer.from("img"), {
          filename,
          contentType: "image/png",
        })
        .expect(200)

      expect(uploads.map((u) => u.originalFilename)).toEqual([filename])
    }
  )
})
