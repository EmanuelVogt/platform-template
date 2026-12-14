import { INTERCEPTORS_METADATA } from "@nestjs/common/constants"
import { describe, expect, it } from "vitest"

import { UploadAccessLinkAvatarController } from "./upload-access-link-avatar.controller"

describe("UploadAccessLinkAvatarController", () => {
  it("decodifica o nome do arquivo como UTF-8", () => {
    const handle = Object.getOwnPropertyDescriptor(
      UploadAccessLinkAvatarController.prototype,
      "handle"
    )?.value as object
    const [FileInterceptor] = Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      handle
    ) as [new () => { multer: { defParamCharset?: string } }]

    expect(new FileInterceptor().multer.defParamCharset).toBe("utf8")
  })
})
