import "reflect-metadata"
import { describe, expect, it } from "vitest"

import { Traced } from "../tracing/traced.decorator"
import {
  NonTransactional,
  Transactional,
} from "../transactional/transactional.decorator"

const TAG = Symbol("tag")

function Tag(value: string): MethodDecorator {
  return (_target, _key, descriptor) => {
    Reflect.defineMetadata(TAG, value, descriptor.value as object)
  }
}

function methodOf(subject: { prototype: object }): object {
  return Object.getOwnPropertyDescriptor(subject.prototype, "handle")
    ?.value as object
}

describe("decorators que embrulham o método preservam o metadado dos de baixo", () => {
  it("@Traced aplicado acima de um decorator de metadado", () => {
    class Subject {
      @Traced()
      @Tag("kept")
      handle(): Promise<void> {
        return Promise.resolve()
      }
    }
    expect(Reflect.getMetadata(TAG, methodOf(Subject))).toBe("kept")
  })

  it("@Transactional aplicado acima de um decorator de metadado", () => {
    class Subject {
      @Transactional()
      @Tag("kept")
      handle(): Promise<void> {
        return Promise.resolve()
      }
    }
    expect(Reflect.getMetadata(TAG, methodOf(Subject))).toBe("kept")
  })

  it("@NonTransactional aplicado acima de um decorator de metadado", () => {
    class Subject {
      @NonTransactional("io externo")
      @Tag("kept")
      handle(): Promise<void> {
        return Promise.resolve()
      }
    }
    expect(Reflect.getMetadata(TAG, methodOf(Subject))).toBe("kept")
  })

  it("a ordem inversa continua registrando", () => {
    class Subject {
      @Tag("kept")
      @Traced()
      @Transactional()
      handle(): Promise<void> {
        return Promise.resolve()
      }
    }
    expect(Reflect.getMetadata(TAG, methodOf(Subject))).toBe("kept")
  })
})
