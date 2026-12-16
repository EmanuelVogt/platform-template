import { createZodDto, ZodSchemaDeclarationException } from "nestjs-zod"
import { describe, expect, it } from "vitest"
import { z } from "zod"

import { StrictZodValidationPipe } from "./strict-zod-validation.pipe"

class NameDto extends createZodDto(z.object({ name: z.string() })) {}

describe("StrictZodValidationPipe", () => {
  const pipe = new StrictZodValidationPipe()

  it("valida um DTO Zod", () => {
    expect(
      pipe.transform({ name: "a" }, { type: "body", metatype: NameDto })
    ).toEqual({ name: "a" })
    expect(() =>
      pipe.transform({}, { type: "body", metatype: NameDto })
    ).toThrow()
  })

  it.each(["body", "query", "param"] as const)(
    "recusa %s tipado com algo que não é DTO Zod",
    (type) => {
      expect(() => pipe.transform("x", { type, metatype: String })).toThrow(
        ZodSchemaDeclarationException
      )
    }
  )

  it("deixa passar parâmetro custom (@UploadedFile)", () => {
    const file = { originalname: "a.png" }
    expect(pipe.transform(file, { type: "custom", metatype: Object })).toBe(
      file
    )
  })
})
