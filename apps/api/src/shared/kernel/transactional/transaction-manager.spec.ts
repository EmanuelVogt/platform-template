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
