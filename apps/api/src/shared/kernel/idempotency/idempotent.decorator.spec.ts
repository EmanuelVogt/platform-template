import "reflect-metadata"

import { describe, expect, it } from "vitest"

import {
  IDEMPOTENT_METADATA,
  Idempotent,
  NOT_IDEMPOTENT_METADATA,
  NotIdempotent,
} from "./idempotent.decorator"

// Constante do @nestjs/swagger fora do exports map: em método, `@ApiHeader`
// grava em `DECORATORS.API_PARAMETERS` com `in: "header"`.
const API_PARAMETERS_METADATA = "swagger/apiParameters"

function handlerOf(decorator: MethodDecorator): object {
  class Probe {
    route(): string {
      return "probe"
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(Probe.prototype, "route")
  if (descriptor === undefined) throw new Error("rota de teste sem descriptor")
  decorator(Probe.prototype, "route", descriptor)
  return descriptor.value as object
}

describe("@Idempotent", () => {
  it("grava as opções e declara o header opcional no OpenAPI", () => {
    const handler = handlerOf(Idempotent({ ttlHours: 24 }))

    expect(Reflect.getMetadata(IDEMPOTENT_METADATA, handler)).toEqual({
      ttlHours: 24,
    })
    const params = Reflect.getMetadata(API_PARAMETERS_METADATA, handler) as {
      name: string
      in: string
      required: boolean
      description: string
    }[]
    expect(params).toHaveLength(1)
    expect(params[0]?.name).toBe("Idempotency-Key")
    expect(params[0]?.in).toBe("header")
    expect(params[0]?.required).toBe(false)
    expect(params[0]?.description).toContain("até 24h")
  })
})

describe("@NotIdempotent", () => {
  it("grava o motivo, sem metadata de idempotência", () => {
    const handler = handlerOf(NotIdempotent("token de uso único"))

    expect(Reflect.getMetadata(NOT_IDEMPOTENT_METADATA, handler)).toBe(
      "token de uso único"
    )
    expect(Reflect.getMetadata(IDEMPOTENT_METADATA, handler)).toBeUndefined()
  })

  it("recusa motivo vazio ou só com espaços", () => {
    expect(() => NotIdempotent("")).toThrow(/motivo não vazio/)
    expect(() => NotIdempotent("   ")).toThrow(/motivo não vazio/)
  })
})
