import { describe, expect, it } from "vitest"

import { makeTestLogger } from "../../test/int/logger"

import {
  TransactionManager,
  TransactionOptionConflictError,
} from "./transaction-manager"

import type {
  DrizzleDb,
  DrizzleExecutor,
} from "../../infra/database/drizzle.provider"

type TxConfig = { isolationLevel?: string; accessMode?: string }

function makeHarness(): {
  txm: TransactionManager
  calls: TxConfig[]
  attempts: () => number
} {
  const calls: TxConfig[] = []
  let attempts = 0
  const executor = {
    transaction: async <T>(
      fn: (tx: DrizzleExecutor) => Promise<T>
    ): Promise<T> => fn(executor),
  } as unknown as DrizzleExecutor
  const db = {
    transaction: async <T>(
      fn: (tx: DrizzleExecutor) => Promise<T>,
      config?: TxConfig
    ): Promise<T> => {
      attempts += 1
      calls.push(config ?? {})
      return fn(executor)
    },
  } as unknown as DrizzleDb
  return {
    txm: new TransactionManager(db, makeTestLogger().loggerFactory),
    calls,
    attempts: () => attempts,
  }
}

function pgError(
  message: string,
  code: string,
  cause?: unknown
): Error & { code: string } {
  return Object.assign(
    cause === undefined ? new Error(message) : new Error(message, { cause }),
    { code }
  )
}

describe("TransactionManager opções e retry", () => {
  it("TransactionOptionConflictError é Error comum com nome próprio", () => {
    const err = new TransactionOptionConflictError("x")

    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe("TransactionOptionConflictError")
  })

  it("raiz aplica isolation e readOnly no transaction físico", async () => {
    const h = makeHarness()

    await h.txm.run(async () => undefined, {
      isolation: "repeatable read",
      readOnly: true,
    })

    expect(h.calls).toEqual([
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ])
  })

  it("join read-only dentro de tx read-write lança TransactionOptionConflictError", async () => {
    const h = makeHarness()
    let innerRan = false

    const promise = h.txm.run(async () => {
      await h.txm.run(
        async () => {
          innerRan = true
        },
        { readOnly: true }
      )
    })

    await expect(promise).rejects.toMatchObject({
      name: "TransactionOptionConflictError",
    })
    await expect(promise).rejects.toThrow(/read only/)
    expect(innerRan).toBe(false)
    expect(h.attempts()).toBe(1)
  })

  it("join com isolation mais forte lança TransactionOptionConflictError", async () => {
    const h = makeHarness()

    const promise = h.txm.run(async () => {
      await h.txm.run(async () => undefined, { isolation: "repeatable read" })
    })

    await expect(promise).rejects.toMatchObject({
      name: "TransactionOptionConflictError",
    })
    await expect(promise).rejects.toThrow(/isolation/)
    expect(h.attempts()).toBe(1)
  })

  it("requires_new com readOnly dentro de tx read-write lança", async () => {
    const h = makeHarness()
    let innerRan = false

    const promise = h.txm.run(async () => {
      await h.txm.run(
        async () => {
          innerRan = true
        },
        { propagation: "requires_new", readOnly: true }
      )
    })

    await expect(promise).rejects.toMatchObject({
      name: "TransactionOptionConflictError",
    })
    expect(innerRan).toBe(false)
    expect(h.attempts()).toBe(1)
  })

  it("requires_new com isolation mais forte lança", async () => {
    const h = makeHarness()

    const promise = h.txm.run(async () => {
      await h.txm.run(async () => undefined, {
        propagation: "requires_new",
        isolation: "serializable",
      })
    })

    await expect(promise).rejects.toMatchObject({
      name: "TransactionOptionConflictError",
    })
    expect(h.attempts()).toBe(1)
  })

  it("join read-write dentro de tx read-only lança", async () => {
    const h = makeHarness()

    const promise = h.txm.run(
      async () => {
        await h.txm.run(async () => undefined, { readOnly: false })
      },
      { readOnly: true }
    )

    await expect(promise).rejects.toMatchObject({
      name: "TransactionOptionConflictError",
    })
  })

  it("join aceita opção igual ou mais fraca e herda a transação", async () => {
    const h = makeHarness()
    let joined = 0

    await h.txm.run(
      async () => {
        await h.txm.run(
          async () => {
            joined += 1
          },
          { isolation: "repeatable read", readOnly: true }
        )
        await h.txm.run(async () => {
          joined += 1
        })
        await h.txm.run(
          async () => {
            joined += 1
          },
          { isolation: "serializable", readOnly: true }
        )
      },
      { isolation: "serializable", readOnly: true }
    )

    expect(joined).toBe(3)
    expect(h.attempts()).toBe(1)
    expect(h.calls).toEqual([
      { isolationLevel: "serializable", accessMode: "read only" },
    ])
  })

  it("join dentro de requires_new também valida contra a transação externa", async () => {
    const h = makeHarness()
    const pedirSerializable = (): Promise<void> =>
      h.txm.run(async () => undefined, { isolation: "serializable" })

    const promise = h.txm.run(async () => {
      await h.txm.run(pedirSerializable, { propagation: "requires_new" })
    })

    await expect(promise).rejects.toMatchObject({
      name: "TransactionOptionConflictError",
    })
  })

  it("retry: 40001 na raiz reexecuta e conclui", async () => {
    const h = makeHarness()
    let runs = 0

    await h.txm.run(async () => {
      runs += 1
      if (runs === 1) {
        throw pgError("could not serialize access", "40001")
      }
    })

    expect(runs).toBe(2)
    expect(h.attempts()).toBe(2)
  })

  it("retry: 40P01 em cause aninhado reexecuta", async () => {
    const h = makeHarness()
    let runs = 0

    await h.txm.run(async () => {
      runs += 1
      if (runs === 1) {
        throw new Error("Failed query", {
          cause: pgError("deadlock detected", "40P01"),
        })
      }
    })

    expect(runs).toBe(2)
    expect(h.attempts()).toBe(2)
  })

  it("retry: limitado a três tentativas e propaga o último erro", async () => {
    const h = makeHarness()
    let runs = 0

    await expect(
      h.txm.run(async () => {
        runs += 1
        throw pgError("deadlock detected", "40P01")
      })
    ).rejects.toMatchObject({ code: "40P01" })

    expect(runs).toBe(3)
    expect(h.attempts()).toBe(3)
  })

  it("retry: erro não retentável não reexecuta", async () => {
    const h = makeHarness()
    let runs = 0

    await expect(
      h.txm.run(async () => {
        runs += 1
        throw pgError("unique violation", "23505")
      })
    ).rejects.toMatchObject({ code: "23505" })

    expect(runs).toBe(1)
    expect(h.attempts()).toBe(1)
  })

  it("retry: onCommit do ensaio abortado não roda e o do commitado roda uma vez", async () => {
    const h = makeHarness()
    let abortedRan = 0
    const commitAttempts: number[] = []

    await h.txm.run(async () => {
      if (h.attempts() === 1) {
        h.txm.onCommit(() => {
          abortedRan += 1
        })
        throw pgError("could not serialize access", "40001")
      }
      h.txm.onCommit(() => {
        commitAttempts.push(h.attempts())
      })
    })

    expect(abortedRan).toBe(0)
    expect(commitAttempts).toEqual([2])
  })

  it("retry: mantém isolation e readOnly em todas as tentativas", async () => {
    const h = makeHarness()
    let runs = 0

    await h.txm.run(
      async () => {
        runs += 1
        if (runs === 1) throw pgError("could not serialize access", "40001")
      },
      { isolation: "repeatable read", readOnly: true }
    )

    expect(h.calls).toEqual([
      { isolationLevel: "repeatable read", accessMode: "read only" },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ])
  })
})
