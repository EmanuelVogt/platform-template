import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { allowTransactionalPassThrough } from "./pass-through"
import { Transactional } from "./transactional.decorator"

class Svc {
  @Transactional()
  run(): Promise<number> {
    return Promise.resolve(42)
  }
}

describe("@Transactional sem manager registrado", () => {
  it("com o opt-in do setup unitário executa direto", async () => {
    await expect(new Svc().run()).resolves.toBe(42)
  })

  describe("sem o opt-in", () => {
    beforeEach(() => {
      allowTransactionalPassThrough()()
    })

    afterEach(() => {
      allowTransactionalPassThrough()
    })

    it("rejeita mesmo com NODE_ENV=test, sem lançar de forma síncrona", async () => {
      expect(process.env.NODE_ENV).toBe("test")

      const promise = new Svc().run()

      await expect(promise).rejects.toThrow(/TransactionManager/)
    })
  })
})
