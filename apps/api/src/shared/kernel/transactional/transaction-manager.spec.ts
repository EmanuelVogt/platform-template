import { describe, expect, it, vi } from "vitest"

import { fakeLogger } from "../../test/unit/logger"
import { mockOf } from "../../test/unit/mock-of"

import { TransactionManager } from "./transaction-manager"

import type { DrizzleDb } from "../../infra/database/drizzle.provider"
import type { LogLine } from "../../test/unit/logger"

type OpenTransaction = DrizzleDb["transaction"]
type Tx = Parameters<Parameters<OpenTransaction>[0]>[0]
type TxConfig = Parameters<OpenTransaction>[1]

function makeHarness(): {
  txm: TransactionManager
  opened: TxConfig[]
  commitErrors: Error[]
  lines: LogLine[]
} {
  const opened: TxConfig[] = []
  const commitErrors: Error[] = []
  const { loggerFactory, lines } = fakeLogger()
  const savepoint: Tx["transaction"] = (fn) => fn(tx)
  const tx: Tx = Object.assign(
    mockOf<Tx>({ execute: vi.fn().mockResolvedValue({ rows: [] }) }),
    { transaction: savepoint }
  )
  const transaction: OpenTransaction = async (fn, config) => {
    opened.push(config)
    const value = await fn(tx)
    const commitError = commitErrors.shift()
    if (commitError) throw commitError
    return value
  }
  const db = Object.assign(mockOf<DrizzleDb>(), { transaction })
  const txm = new TransactionManager(db, loggerFactory)
  return { txm, opened, commitErrors, lines }
}

function pgError(code: string): Error & { code: string } {
  return Object.assign(new Error(`pg ${code}`), { code })
}

describe("TransactionManager: nova tentativa na raiz", () => {
  it.each(["40001", "40P01"])(
    "%s reexecuta numa transação nova e conclui",
    async (code) => {
      const h = makeHarness()
      let runs = 0

      const result = await h.txm.run(() => {
        runs += 1
        return runs === 1
          ? Promise.reject(pgError(code))
          : Promise.resolve(runs)
      })

      expect(result).toBe(2)
      expect(h.opened).toHaveLength(2)
      expect(h.lines).toEqual([
        expect.objectContaining({ msg: "transaction.retry", attempt: 1 }),
      ])
    }
  )

  it("para na terceira tentativa e propaga o erro", async () => {
    const h = makeHarness()

    await expect(
      h.txm.run(() => Promise.reject(pgError("40P01")))
    ).rejects.toMatchObject({ code: "40P01" })

    expect(h.opened).toHaveLength(3)
  })

  it("não reexecuta outro erro", async () => {
    const h = makeHarness()

    await expect(
      h.txm.run(() => Promise.reject(pgError("23505")))
    ).rejects.toMatchObject({ code: "23505" })

    expect(h.opened).toHaveLength(1)
  })

  it("descarta o onCommit da tentativa abortada", async () => {
    const h = makeHarness()
    const committed: number[] = []
    let runs = 0

    await h.txm.run(() => {
      runs += 1
      const attempt = runs
      h.txm.onCommit(() => {
        committed.push(attempt)
      })
      return attempt === 1
        ? Promise.reject(pgError("40001"))
        : Promise.resolve()
    })

    expect(committed).toEqual([2])
  })

  it("mantém isolation e readOnly em todas as tentativas", async () => {
    const h = makeHarness()
    let runs = 0

    await h.txm.run(
      () => {
        runs += 1
        return runs === 1 ? Promise.reject(pgError("40001")) : Promise.resolve()
      },
      { isolation: "repeatable read", readOnly: true }
    )

    const config = {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    }
    expect(h.opened).toEqual([config, config])
  })

  it("40001 levantado pelo COMMIT também reexecuta", async () => {
    const h = makeHarness()
    h.commitErrors.push(pgError("40001"))
    const committed: number[] = []
    let runs = 0

    await h.txm.run(() => {
      runs += 1
      const attempt = runs
      h.txm.onCommit(() => {
        committed.push(attempt)
      })
      return Promise.resolve()
    })

    expect(committed).toEqual([2])
  })

  it("erro vindo de um requires_new reexecuta a raiz, com o mesmo teto", async () => {
    const h = makeHarness()
    let innerRuns = 0

    await expect(
      h.txm.run(() =>
        h.txm.run(
          () => {
            innerRuns += 1
            return Promise.reject(pgError("40P01"))
          },
          { propagation: "requires_new" }
        )
      )
    ).rejects.toMatchObject({ code: "40P01" })

    expect(innerRuns).toBe(3)
    expect(h.opened).toHaveLength(3)
  })

  it("um join que falha reexecuta a raiz inteira, não só o join", async () => {
    const h = makeHarness()
    let outerRuns = 0
    let innerRuns = 0

    await h.txm.run(async () => {
      outerRuns += 1
      await h.txm.run(() => {
        innerRuns += 1
        return innerRuns === 1
          ? Promise.reject(pgError("40001"))
          : Promise.resolve()
      })
    })

    expect({ outerRuns, innerRuns }).toEqual({ outerRuns: 2, innerRuns: 2 })
    expect(h.opened).toHaveLength(2)
  })
})

describe("TransactionManager: onRollback", () => {
  function recorder(): {
    seen: unknown[]
    record: (err: unknown) => void
  } {
    const seen: unknown[] = []
    return { seen, record: (err) => void seen.push(err) }
  }

  it("roda depois do rollback, fora da transação, com o erro que a desfez", async () => {
    const h = makeHarness()
    const failure = pgError("23505")
    const seen: { err: unknown; inTx: boolean }[] = []

    await expect(
      h.txm.run(() => {
        h.txm.onRollback((err) => {
          seen.push({ err, inTx: h.txm.isInTransaction() })
        })
        return Promise.reject(failure)
      })
    ).rejects.toBe(failure)

    expect(seen).toEqual([{ err: failure, inTx: false }])
  })

  it("não roda quando a transação commita", async () => {
    const h = makeHarness()
    const { seen, record } = recorder()

    await h.txm.run(() => {
      h.txm.onRollback(record)
      return Promise.resolve()
    })

    expect(seen).toEqual([])
  })

  it("tentativa reexecutada não dispara; a última dispara uma vez", async () => {
    const h = makeHarness()
    const { seen, record } = recorder()

    await expect(
      h.txm.run(() => {
        h.txm.onRollback(record)
        return Promise.reject(pgError("40001"))
      })
    ).rejects.toMatchObject({ code: "40001" })

    expect(h.opened).toHaveLength(3)
    expect(seen).toHaveLength(1)
  })

  it.each([
    { outer: "commita", outerFails: false },
    { outer: "também falha", outerFails: true },
  ])(
    "requires_new desfeito dispara uma vez, com o erro dele, quando a raiz $outer",
    async ({ outerFails }) => {
      const h = makeHarness()
      const inner = new Error("inner")
      const { seen, record } = recorder()
      let duringRoot = -1

      const run = h.txm.run(async () => {
        await h.txm
          .run(
            () => {
              h.txm.onRollback(record)
              return Promise.reject(inner)
            },
            { propagation: "requires_new" }
          )
          .catch(() => undefined)
        duringRoot = seen.length
        if (outerFails) throw new Error("outer")
      })
      await run.catch(() => undefined)

      expect(duringRoot).toBe(0)
      expect(seen).toEqual([inner])
    }
  )

  it("requires_new que terminou bem dispara se a raiz for desfeita", async () => {
    const h = makeHarness()
    const outer = new Error("outer")
    const { seen, record } = recorder()

    await expect(
      h.txm.run(async () => {
        await h.txm.run(
          () => {
            h.txm.onRollback(record)
            return Promise.resolve()
          },
          { propagation: "requires_new" }
        )
        throw outer
      })
    ).rejects.toBe(outer)

    expect(seen).toEqual([outer])
  })

  it("falha do callback é logada e não troca o erro do chamador", async () => {
    const h = makeHarness()
    const failure = new Error("original")
    const { seen, record } = recorder()

    await expect(
      h.txm.run(() => {
        h.txm.onRollback(() => {
          throw new Error("hook")
        })
        h.txm.onRollback(record)
        return Promise.reject(failure)
      })
    ).rejects.toBe(failure)

    expect(seen).toEqual([failure])
    expect(h.lines).toEqual([
      expect.objectContaining({ msg: "transaction.on_rollback_failed" }),
    ])
  })

  it("fora de uma transação, ou depois que ela terminou, lança", async () => {
    const h = makeHarness()
    expect(() => {
      h.txm.onRollback(() => undefined)
    }).toThrow(/onRollback exige/)

    let late: Promise<void> = Promise.resolve()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await h.txm.run(() => {
      late = gate.then(() => {
        h.txm.onRollback(() => undefined)
      })
      return Promise.resolve()
    })
    release()
    await expect(late).rejects.toThrow()
  })
})
