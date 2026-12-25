import { eq, sql } from "drizzle-orm"
import { describe, expect, it } from "vitest"

import { makeTestLogger } from "../../test/int/logger"
import { withTestDb } from "../../test/int/with-test-db"
import { fakeRequestContext } from "../../test/unit/request-context"
import { RequestContext } from "../context/request-context"
import { NestedAcquisitionError } from "../errors/nested-acquisition.error"
import {
  NonTransactionalInTransactionError,
  TransactionClosedError,
  TransactionOptionsConflictError,
  TransactionRollbackOnlyError,
} from "../errors/transaction-scope.errors"
import { processedEvents } from "../outbox/processed-events.table"

import {
  getActiveTransactionManager,
  TransactionManager,
} from "./transaction-manager"
import { NonTransactional, Transactional } from "./transactional.decorator"

describe("TransactionManager (integração)", () => {
  const suite = withTestDb({ schemas: ["_kernel"] })

  function insert(eventId: string): Promise<unknown> {
    return suite.txm
      .getExecutor()
      .insert(processedEvents)
      .values({ eventId, consumer: "c" })
  }

  async function ids(): Promise<string[]> {
    const rows = await suite.db.select().from(processedEvents)
    return rows.map((r) => r.eventId).sort()
  }

  it("commita as escritas do run", async () => {
    await suite.txm.run(async () => {
      await insert("e1")
    })
    expect(await ids()).toEqual(["e1"])
  })

  it("faz rollback quando o run lança", async () => {
    await expect(
      suite.txm.run(async () => {
        await insert("e2")
        throw new Error("boom")
      })
    ).rejects.toThrow("boom")
    expect(await ids()).toEqual([])
  })

  it("join: run aninhado compartilha a tx (rollback derruba os dois)", async () => {
    await expect(
      suite.txm.run(async () => {
        await insert("a")
        await suite.txm.run(async () => {
          await insert("b")
        })
        throw new Error("rollback")
      })
    ).rejects.toThrow()
    expect(await ids()).toEqual([])
  })

  it("requires_new: savepoint enxerga escrita não-commitada do pai", async () => {
    let innerSawParent = false
    await suite.txm.run(async () => {
      await insert("parent")
      await suite.txm.run(
        async () => {
          const rows = await suite.txm
            .getExecutor()
            .select()
            .from(processedEvents)
            .where(eq(processedEvents.eventId, "parent"))
          innerSawParent = rows.length === 1
        },
        { propagation: "requires_new" }
      )
    })
    expect(innerSawParent).toBe(true)
  })

  it("requires_new: rollback do savepoint não derruba o pai", async () => {
    await suite.txm.run(async () => {
      await insert("outer")
      await expect(
        suite.txm.run(
          async () => {
            await insert("inner")
            throw new Error("inner falha")
          },
          { propagation: "requires_new" }
        )
      ).rejects.toThrow()
    })
    expect(await ids()).toEqual(["outer"])
  })

  it("onCommit roda após o COMMIT", async () => {
    let ran = false
    await suite.txm.run(async () => {
      suite.txm.onCommit(() => {
        ran = true
      })
      expect(ran).toBe(false)
    })
    expect(ran).toBe(true)
  })

  it("falha em onCommit não desfaz o commit", async () => {
    await expect(
      suite.txm.run(async () => {
        await insert("e9")
        suite.txm.onCommit(() => {
          throw new Error("hook falhou")
        })
      })
    ).resolves.toBeUndefined()
    expect(await ids()).toEqual(["e9"])
  })

  it("getExecutor fora de tx usa a raiz (autocommit)", async () => {
    await insert("root1")
    expect(await ids()).toEqual(["root1"])
  })

  it("requires_new: onCommit defere até o COMMIT do pai", async () => {
    let ran = false
    const markRan = (): void => {
      ran = true
    }
    await suite.txm.run(async () => {
      await suite.txm.run(
        async () => {
          await insert("inner")
          suite.txm.onCommit(markRan)
        },
        { propagation: "requires_new" }
      )
      // savepoint liberou, mas o hook deferiu para o COMMIT do pai
      expect(ran).toBe(false)
    })
    expect(ran).toBe(true)
  })

  it("outsideTransaction fora de tx grava na raiz", async () => {
    await suite.txm
      .outsideTransaction()
      .insert(processedEvents)
      .values({ eventId: "fora", consumer: "c" })
    expect(await ids()).toEqual(["fora"])
  })

  it("outsideTransaction dentro do run lança e derruba a transação", async () => {
    await expect(
      suite.txm.run(async () => {
        await insert("nao-persiste")
        suite.txm.outsideTransaction()
      })
    ).rejects.toThrow(NestedAcquisitionError)
    expect(await ids()).toEqual([])
  })

  it("outsideTransaction lança também dentro de requires_new", async () => {
    await expect(
      suite.txm.run(async () => {
        await suite.txm.run(
          () => {
            suite.txm.outsideTransaction()
            return Promise.resolve()
          },
          { propagation: "requires_new" }
        )
      })
    ).rejects.toThrow(NestedAcquisitionError)
  })

  it("requires_new: rollback do pai cancela onCommit deferido", async () => {
    let ran = false
    const markRan = (): void => {
      ran = true
    }
    await expect(
      suite.txm.run(async () => {
        await suite.txm.run(
          async () => {
            await insert("inner")
            suite.txm.onCommit(markRan)
          },
          { propagation: "requires_new" }
        )
        throw new Error("pai falha")
      })
    ).rejects.toThrow("pai falha")
    expect(ran).toBe(false)
  })

  it("onModuleInit registra o manager ativo para o @Transactional alcançar", () => {
    suite.txm.onModuleInit()

    expect(getActiveTransactionManager()).toBe(suite.txm)
  })

  it("onCommit fora de uma transação lança", () => {
    expect(() => {
      suite.txm.onCommit(() => undefined)
    }).toThrow("onCommit exige uma transação aberta")
  })

  it("isInTransaction reflete a tx ativa dentro e fora do run", async () => {
    expect(suite.txm.isInTransaction()).toBe(false)
    let insideRun = false
    await suite.txm.run(async () => {
      insideRun = suite.txm.isInTransaction()
    })
    expect(insideRun).toBe(true)
    expect(suite.txm.isInTransaction()).toBe(false)
  })

  it("carimba app.audit_ctx com o ator do RequestContext dentro da tx", async () => {
    const requestContext = new RequestContext()
    const txmComContexto = new TransactionManager(
      suite.db,
      makeTestLogger().loggerFactory,
      requestContext
    )
    const store = fakeRequestContext({
      correlationId: "corr-audit",
      origin: "job",
      actor: { id: "user-42", kind: "user" },
    })
    // `observed` sai como retorno da cadeia awaited, nunca de mutação de um
    // `let` fechado por closure: reatribuir de dentro do callback aninhado
    // faz o checker perder a narrowing e ler o tipo como sempre-nulo no ponto
    // de uso (COV-08) — o retorno explícito devolve o tipo real, `string |
    // null`, e a asserção abaixo prova o conteúdo carimbado de verdade.
    const observed = await requestContext.run(store, () =>
      txmComContexto.run(async () => {
        const result = await txmComContexto.getExecutor().execute<{
          ctx: string
        }>(sql`SELECT current_setting('app.audit_ctx', true) AS ctx`)
        return result.rows.at(0)?.ctx ?? null
      })
    )

    expect(observed).not.toBeNull()
    expect(JSON.parse(observed ?? "")).toEqual({
      actor_user_id: "user-42",
      correlation_id: "corr-audit",
      origin: "job",
    })
  })

  it("withTestDb registra o manager: @Transactional abre tx de verdade", async () => {
    expect(getActiveTransactionManager()).toBe(suite.txm)
    const insertRow = insert
    class Svc {
      @Transactional()
      async write(): Promise<void> {
        await insertRow("decorated")
        throw new Error("falha depois da escrita")
      }
    }

    await expect(new Svc().write()).rejects.toThrow("falha depois da escrita")
    expect(await ids()).toEqual([])
  })

  describe("escopo encerrado", () => {
    // Continuação solta: nasce dentro da tx e só roda depois do COMMIT.
    async function straggler(
      use: () => unknown
    ): Promise<{ stale: Promise<unknown> }> {
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      let stale: Promise<unknown> = Promise.resolve()
      await suite.txm.run(() => {
        stale = gate.then(use)
        return Promise.resolve()
      })
      release()
      return { stale }
    }

    it("getExecutor lança numa continuação solta após o COMMIT", async () => {
      const { stale } = await straggler(() => {
        suite.txm.getExecutor()
      })
      await expect(stale).rejects.toThrow(TransactionClosedError)
    })

    it("run() num escopo encerrado lança em vez de entrar em tx morta", async () => {
      const { stale } = await straggler(() =>
        suite.txm.run(() => insert("tarde").then(() => undefined))
      )
      await expect(stale).rejects.toThrow(TransactionClosedError)
      expect(await ids()).toEqual([])
    })
  })

  describe("rollback-only", () => {
    async function swallowedFailingJoin(): Promise<void> {
      try {
        await suite.txm.run(async () => {
          await insert("inner")
          throw new Error("join falha")
        })
      } catch {
        // engolido de propósito
      }
    }

    it("join que falha e é engolido pelo chamador derruba a tx e recusa o commit", async () => {
      let ran = false
      await expect(
        suite.txm.run(async () => {
          suite.txm.onCommit(() => {
            ran = true
          })
          await insert("pai")
          try {
            await suite.txm.run(async () => {
              await insert("filho")
              throw new Error("filho falha")
            })
          } catch {
            // engolido de propósito
          }
        })
      ).rejects.toThrow(TransactionRollbackOnlyError)
      expect(await ids()).toEqual([])
      expect(ran).toBe(false)
    })

    it("violação de unicidade engolida num join não commita nem dispara onCommit", async () => {
      let ran = false
      await expect(
        suite.txm.run(async () => {
          suite.txm.onCommit(() => {
            ran = true
          })
          await insert("dup")
          try {
            await suite.txm.run(async () => {
              await insert("dup")
            })
          } catch {
            // engolido de propósito: a tx do servidor já está abortada
          }
        })
      ).rejects.toThrow()
      expect(await ids()).toEqual([])
      expect(ran).toBe(false)
    })

    it("erro de query engolido no corpo da raiz rejeita em vez de fingir que commitou", async () => {
      let ran = false
      await expect(
        suite.txm.run(async () => {
          suite.txm.onCommit(() => {
            ran = true
          })
          await insert("dup")
          await insert("dup").catch(() => undefined)
        })
      ).rejects.toMatchObject({ cause: { code: "25P02" } })
      expect(await ids()).toEqual([])
      expect(ran).toBe(false)
    })

    it("erro de query engolido fora de um requires_new que falhou não derruba a raiz", async () => {
      await suite.txm.run(async () => {
        await insert("dup")
        await suite.txm
          .run(() => insert("dup"), { propagation: "requires_new" })
          .catch(() => undefined)
      })
      expect(await ids()).toEqual(["dup"])
    })

    it("join dentro de requires_new marca só o savepoint, não o pai", async () => {
      await suite.txm.run(async () => {
        await insert("outer")
        await expect(
          suite.txm.run(
            async () => {
              await swallowedFailingJoin()
            },
            { propagation: "requires_new" }
          )
        ).rejects.toThrow(TransactionRollbackOnlyError)
      })
      expect(await ids()).toEqual(["outer"])
    })
  })

  describe("isolation e readOnly num join", () => {
    it("join pedindo isolation mais forte lança", async () => {
      await expect(
        suite.txm.run(() =>
          suite.txm.run(() => Promise.resolve(), { isolation: "serializable" })
        )
      ).rejects.toThrow(TransactionOptionsConflictError)
    })

    it("join pedindo readOnly numa tx de escrita lança", async () => {
      await expect(
        suite.txm.run(() =>
          suite.txm.run(() => Promise.resolve(), { readOnly: true })
        )
      ).rejects.toThrow(TransactionOptionsConflictError)
    })

    it("join com opção igual ou mais fraca é aceito", async () => {
      const weakerJoin = (): Promise<void> =>
        suite.txm.run(() => insert("ok").then(() => undefined), {
          isolation: "read committed",
        })
      await suite.txm.run(weakerJoin, { isolation: "serializable" })
      expect(await ids()).toEqual(["ok"])
    })

    it("a tx raiz readOnly aplica de fato o modo (escrita falha)", async () => {
      await expect(
        suite.txm.run(() => insert("ro").then(() => undefined), {
          readOnly: true,
        })
      ).rejects.toThrow()
      expect(await ids()).toEqual([])
    })

    it("requires_new herda o modo e rejeita pedido mais forte", async () => {
      await expect(
        suite.txm.run(() =>
          suite.txm.run(() => Promise.resolve(), {
            propagation: "requires_new",
            isolation: "repeatable read",
          })
        )
      ).rejects.toThrow(TransactionOptionsConflictError)
    })
  })

  it("requires_new irmãos em paralelo: rollback de um não desfaz o outro", async () => {
    await suite.txm.run(async () => {
      let bothStarted: () => void = () => undefined
      const gate = new Promise<void>((resolve) => {
        bothStarted = resolve
      })
      const ok = suite.txm.run(
        async () => {
          await gate
          await insert("irmao-ok")
        },
        { propagation: "requires_new" }
      )
      const bad = suite.txm.run(
        async () => {
          await insert("irmao-ruim")
          throw new Error("irmão falha")
        },
        { propagation: "requires_new" }
      )
      bothStarted()
      await expect(bad).rejects.toThrow("irmão falha")
      await ok
    })
    expect(await ids()).toEqual(["irmao-ok"])
  })

  it("conflito de serialização real (40001) reexecuta e commita uma vez", async () => {
    await insert("disputado")
    let release: () => void = () => undefined
    // Encadeado fora da tx: dentro dela o pool recusaria a segunda conexão.
    const concurrent = new Promise<void>((resolve) => {
      release = resolve
    }).then(() =>
      suite.db
        .update(processedEvents)
        .set({ processedAt: sql`now()` })
        .where(eq(processedEvents.eventId, "disputado"))
    )
    const commits: number[] = []
    let runs = 0

    await suite.txm.run(
      async () => {
        runs += 1
        const attempt = runs
        suite.txm.onCommit(() => {
          commits.push(attempt)
        })
        const tx = suite.txm.getExecutor()
        await tx.select().from(processedEvents)
        release()
        await concurrent
        await tx
          .update(processedEvents)
          .set({ consumer: `tentativa-${String(attempt)}` })
          .where(eq(processedEvents.eventId, "disputado"))
      },
      { isolation: "repeatable read" }
    )

    const rows = await suite.db.select().from(processedEvents)
    expect(rows.map((r) => r.consumer)).toEqual(["tentativa-2"])
    expect(commits).toEqual([2])
  })

  describe("@NonTransactional", () => {
    class Io {
      @NonTransactional("io externo")
      async fetchRemote(): Promise<string> {
        return Promise.resolve("remoto")
      }
    }

    it("lança quando chamado dentro de uma transação", async () => {
      await expect(suite.txm.run(() => new Io().fetchRemote())).rejects.toThrow(
        NonTransactionalInTransactionError
      )
    })

    it("roda normalmente fora de transação", async () => {
      await expect(new Io().fetchRemote()).resolves.toBe("remoto")
    })
  })
})
