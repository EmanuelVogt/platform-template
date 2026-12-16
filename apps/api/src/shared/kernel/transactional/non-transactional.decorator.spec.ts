import { describe, expect, it } from "vitest"

import { mockOf } from "../../test/unit/mock-of"
import { NonTransactionalInTransactionError } from "../errors/transaction-scope.errors"

import { newTxScope, runInTxScope } from "./transaction-context"
import { NonTransactional } from "./transactional.decorator"

import type { DrizzleRootExecutor } from "../../infra/database/drizzle.provider"

describe("@NonTransactional — declara ausência de transação, com motivo", () => {
  it("não embrulha o método: o corpo original roda intacto", async () => {
    class Subject {
      @NonTransactional("io externo: stream do storage")
      async execute(): Promise<string> {
        return Promise.resolve("ok")
      }
    }

    await expect(new Subject().execute()).resolves.toBe("ok")
  })

  it("chamado com transação ativa lança, com o método e o motivo", () => {
    class Subject {
      @NonTransactional("io externo: stream do storage")
      execute(): string {
        return "ok"
      }
    }

    runInTxScope(newTxScope(mockOf<DrizzleRootExecutor>()), () => {
      expect(() => new Subject().execute()).toThrow(
        NonTransactionalInTransactionError
      )
    })
  })

  it("motivo vazio ou só espaço lança na definição da classe", () => {
    expect(() => NonTransactional("")).toThrow(
      "@NonTransactional exige um motivo não vazio"
    )
    expect(() => NonTransactional("   ")).toThrow(
      "@NonTransactional exige um motivo não vazio"
    )
  })
})
