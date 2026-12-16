import { AsyncLocalStorage } from "node:async_hooks"
import { performance } from "node:perf_hooks"

import { sql } from "drizzle-orm"
import { Pool } from "pg"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

import { parseEnv } from "../../config/env"
import { NestedAcquisitionError } from "../../kernel/errors/nested-acquisition.error"
import { PoolSaturatedError } from "../../kernel/errors/pool-saturated.error"
import { processedEvents } from "../../kernel/outbox/processed-events.table"
import { TransactionManager } from "../../kernel/transactional/transaction-manager"
import {
  createTestDb,
  testDatabaseUrl,
  truncateKernel,
} from "../../test/int/db"
import { makeTestLogger } from "../../test/int/logger"

import { ApplicationPool } from "./application-pool"
import { poolConfig } from "./connection-config"

import type { DrizzleDb } from "./drizzle.provider"
import type { Env } from "../../config/env"
import type { AppLogger } from "../../kernel/logging/logger.factory"
import type { EventEmitter } from "node:events"
import type { PoolClient } from "pg"
import type { MockInstance } from "vitest"

describe("ApplicationPool (integração)", () => {
  let pool: ApplicationPool
  let db: DrizzleDb
  let txm: TransactionManager

  beforeAll(() => {
    pool = new ApplicationPool(
      {
        connectionString: testDatabaseUrl(),
        max: 5,
        connectionTimeoutMillis: 5000,
      },
      { maxWaiting: 20, acquireWarnMs: 500 }
    )
    db = createTestDb(pool)
    txm = new TransactionManager(db, makeTestLogger().loggerFactory)
  })

  afterAll(async () => {
    await pool.end()
  })

  beforeEach(async () => {
    await truncateKernel(pool)
  })

  it("o callback de connect() mantém o AsyncLocalStorage de quem pediu, mesmo quando a fila o entrega no release de outro", async () => {
    const small = new ApplicationPool(
      {
        connectionString: testDatabaseUrl(),
        max: 1,
        connectionTimeoutMillis: 5000,
      },
      { maxWaiting: 5, acquireWarnMs: 500 }
    )
    const als = new AsyncLocalStorage<string>()
    try {
      const holder = await small.connect()
      const seen = new Promise<string | undefined>((resolve) => {
        als.run("quem-pediu", () => {
          small.connect((_err, _client, done) => {
            resolve(als.getStore())
            done()
          })
        })
      })
      // O release roda fora do contexto de quem está na fila.
      holder.release()
      expect(await seen).toBe("quem-pediu")
    } finally {
      await small.end()
    }
  })

  function insert(eventId: string): Promise<unknown> {
    return txm
      .getExecutor()
      .insert(processedEvents)
      .values({ eventId, consumer: "c" })
  }

  async function ids(): Promise<string[]> {
    const rows = await db.select().from(processedEvents)
    return rows.map((r) => r.eventId).sort()
  }

  describe("é um pool de verdade", () => {
    it("mantém instanceof Pool (o drizzle decide o modo por isso)", () => {
      expect(pool).toBeInstanceOf(Pool)
    })
  })

  describe("fora de transação a aquisição prossegue", () => {
    it("pool.query executa", async () => {
      const result = await pool.query<{ um: number }>("SELECT 1 AS um")
      expect(result.rows.at(0)?.um).toBe(1)
    })

    it("pool.connect entrega um client utilizável", async () => {
      const client = await pool.connect()
      try {
        const result = await client.query<{ dois: number }>("SELECT 2 AS dois")
        expect(result.rows.at(0)?.dois).toBe(2)
      } finally {
        client.release()
      }
    })
  })

  describe("dentro de transação a aquisição é recusada", () => {
    it("pool.query rejeita a promise em vez de lançar síncrono", async () => {
      await txm.run(async () => {
        let pending: Promise<unknown> | undefined
        const acquire = (): void => {
          pending = pool.query("SELECT 1")
        }

        expect(acquire).not.toThrow()
        await expect(pending).rejects.toThrow(NestedAcquisitionError)
      })
    })

    it("pool.query dentro do run derruba a transação e não persiste nada", async () => {
      await expect(
        txm.run(async () => {
          await insert("perdido")
          await pool.query("SELECT 1")
        })
      ).rejects.toThrow(NestedAcquisitionError)
      expect(await ids()).toEqual([])
    })

    it("pool.connect rejeita a promise em vez de lançar síncrono", async () => {
      await txm.run(async () => {
        let pending: Promise<PoolClient> | undefined
        const acquire = (): void => {
          pending = pool.connect()
        }

        expect(acquire).not.toThrow()
        await expect(pending).rejects.toThrow(NestedAcquisitionError)
      })
    })

    it("pool.connect derruba a transação quando a recusa não é tratada", async () => {
      await expect(
        txm.run(async () => {
          await pool.connect()
        })
      ).rejects.toThrow(NestedAcquisitionError)
    })

    it("a mensagem aponta as saídas suportadas", async () => {
      await txm.run(async () => {
        await expect(pool.query("SELECT 1")).rejects.toThrow(
          /getExecutor\(\).*requires_new.*onCommit/s
        )
      })
    })
  })

  describe("caminhos legítimos continuam passando", () => {
    it("a abertura da transação de topo passa pela guarda", async () => {
      await txm.run(async () => {
        await insert("topo")
      })
      expect(await ids()).toEqual(["topo"])
    })

    it("onCommit gravando na raiz passa (o ALS já esvaziou)", async () => {
      await txm.run(async () => {
        const insertAfterCommit = async (): Promise<void> => {
          await db
            .insert(processedEvents)
            .values({ eventId: "pos-commit", consumer: "c" })
        }

        await insert("na-tx")
        txm.onCommit(insertAfterCommit)
      })
      expect(await ids()).toEqual(["na-tx", "pos-commit"])
    })

    it("requires_new segue em SAVEPOINT sem pedir conexão ao pool", async () => {
      await txm.run(async () => {
        const insertChild = async (): Promise<void> => {
          await insert("filho")
        }

        await insert("pai")
        await txm.run(insertChild, { propagation: "requires_new" })
      })
      expect(await ids()).toEqual(["filho", "pai"])
    })

    it("rollback do SAVEPOINT não derruba o pai (mesma conexão)", async () => {
      await txm.run(async () => {
        const insertThenFail = async (): Promise<void> => {
          await insert("descartado")
          throw new Error("falha interna")
        }

        await insert("sobrevive")
        await expect(
          txm.run(insertThenFail, { propagation: "requires_new" })
        ).rejects.toThrow("falha interna")
      })
      expect(await ids()).toEqual(["sobrevive"])
    })
  })

  describe("teto da fila", () => {
    function limitedPool(): ApplicationPool {
      return new ApplicationPool(
        {
          connectionString: testDatabaseUrl(),
          max: 2,
          connectionTimeoutMillis: 5000,
        },
        { maxWaiting: 1, acquireWarnMs: 500 }
      )
    }

    it("recusa na hora a aquisição que estouraria a fila", async () => {
      const limited = limitedPool()
      let first: PoolClient | undefined
      let second: PoolClient | undefined
      let queued: Promise<PoolClient> | undefined
      try {
        first = await limited.connect()
        second = await limited.connect()
        queued = limited.connect()
        expect(limited.waitingCount).toBe(1)

        const startedAt = performance.now()
        let refused: Promise<PoolClient> | undefined
        expect(() => {
          refused = limited.connect()
        }).not.toThrow()
        await expect(refused).rejects.toThrow(PoolSaturatedError)
        expect(performance.now() - startedAt).toBeLessThan(100)
      } finally {
        first?.release()
        second?.release()
        ;(await queued)?.release()
        await limited.end()
      }
    })

    it("pool.query no teto rejeita com o mesmo erro (forma callback)", async () => {
      const limited = limitedPool()
      let first: PoolClient | undefined
      let second: PoolClient | undefined
      let queued: Promise<PoolClient> | undefined
      try {
        first = await limited.connect()
        second = await limited.connect()
        queued = limited.connect()
        expect(limited.waitingCount).toBe(1)

        await expect(limited.query("SELECT 1")).rejects.toThrow(
          PoolSaturatedError
        )
      } finally {
        first?.release()
        second?.release()
        ;(await queued)?.release()
        await limited.end()
      }
    })

    // Abertura de tx de topo não tem prioridade sobre requisição comum: no teto
    // da fila ela recebe o mesmo 503, na hora, e o corpo nunca chega a rodar.
    it("tx de topo aberta no teto da fila falha com o mesmo 503, sem rodar o corpo", async () => {
      const limited = limitedPool()
      const limitedTxm = new TransactionManager(
        createTestDb(limited),
        makeTestLogger().loggerFactory
      )
      let first: PoolClient | undefined
      let second: PoolClient | undefined
      let queued: Promise<PoolClient> | undefined
      try {
        first = await limited.connect()
        second = await limited.connect()
        queued = limited.connect()
        expect(limited.waitingCount).toBe(1)

        let bodyRan = false
        const startedAt = performance.now()
        const err = await limitedTxm
          .run(async () => {
            bodyRan = true
          })
          .catch((e: unknown) => e)

        expect(err).toBeInstanceOf(PoolSaturatedError)
        expect(err).not.toBeInstanceOf(NestedAcquisitionError)
        expect(bodyRan).toBe(false)
        expect(performance.now() - startedAt).toBeLessThan(100)
      } finally {
        first?.release()
        second?.release()
        ;(await queued)?.release()
        await limited.end()
      }
    })

    it("a mensagem da saturação não vaza connection string, SQL nem contadores", () => {
      const err = new PoolSaturatedError()
      expect(err.message).toBe("Serviço temporariamente indisponível")
      expect(err.status).toBe(503)
      expect(err.retryAfterSeconds).toBe(1)
      for (const leak of ["postgres://", "SELECT", "waiting", "timeout"]) {
        expect(err.message).not.toContain(leak)
      }
    })
  })

  describe("timeout de aquisição (T21)", () => {
    /**
     * `max: 1` com o único client retido: quem chega depois espera na fila e
     * estoura `connectionTimeoutMillis` — o timeout de aquisição de verdade,
     * que é o caso a embrulhar em 503 (falha de conexão real fica de fora).
     * `connectionTimeoutMillis` governa as DUAS pontas do pg-pool: a conexão
     * física real que abre `held` (varia com a carga do host/Docker) e o
     * temporizador puro que rejeita quem fica na fila. Um valor apertado (ex.:
     * 150ms) corre risco de derrubar a própria conexão real sob host lento —
     * flake por velocidade do host, não pela saturação que o teste quer
     * provar. Uma folga confortável tira a corrida: a conexão real sempre
     * cabe, e o temporizador da fila segue determinístico (não é I/O).
     */
    function saturatedPool(logger: AppLogger): ApplicationPool {
      return new ApplicationPool(
        {
          connectionString: testDatabaseUrl(),
          max: 1,
          connectionTimeoutMillis: 2000,
        },
        { maxWaiting: 20, acquireWarnMs: 5000, logger }
      )
    }

    function poolLogger(): AppLogger {
      return makeTestLogger().loggerFactory.forModule("ApplicationPool")
    }

    it("as duas formas de connect saem com PoolSaturatedError e o log traz o pool do instante", async () => {
      const logger = poolLogger()
      const warn = vi.spyOn(logger, "warn")
      const pending = saturatedPool(logger)
      const held = await pending.connect()
      try {
        const first = pending.connect().catch((err: unknown) => err)
        const second = pending.query("SELECT 1").catch((err: unknown) => err)

        expect(await first).toBeInstanceOf(PoolSaturatedError)
        expect(await second).toBeInstanceOf(PoolSaturatedError)

        const snapshots = warn.mock.calls
          .filter(([msg]) => msg === "db.pool_acquire_timeout")
          .map(([, bindings]) => bindings)
        expect(snapshots.at(0)).toEqual({
          totalCount: 1,
          idleCount: 0,
          waitingCount: 1,
        })
        // O retrato é do instante: aqui a fila já esvaziou, então waitingCount 1
        // só pode ter sido lido dentro do callback do pg.
        expect(pending.waitingCount).toBe(0)
      } finally {
        held.release()
        await pending.end()
      }
    })

    it("falha de conexão de verdade não vira saturação", async () => {
      const url = new URL(testDatabaseUrl())
      url.pathname = "/banco_que_nao_existe"
      const broken = new ApplicationPool(
        { connectionString: url.toString(), connectionTimeoutMillis: 5000 },
        { maxWaiting: 20, acquireWarnMs: 500 }
      )
      try {
        const failure = await broken.connect().catch((err: unknown) => err)
        expect(failure).toBeInstanceOf(Error)
        expect(failure).not.toBeInstanceOf(PoolSaturatedError)
        expect((failure as { code?: string }).code).toBe("3D000")
      } finally {
        await broken.end()
      }
    })
  })

  describe("saturação observável (T22)", () => {
    /**
     * `acquireWarnMs: 0` põe o limiar abaixo de qualquer espera real, então o
     * log não depende de dormir no teste; quem segura o único client é um
     * `pg_sleep` no servidor, e não um timer local.
     */
    function warnOnEveryAcquire(logger: AppLogger): ApplicationPool {
      return new ApplicationPool(
        {
          connectionString: testDatabaseUrl(),
          max: 1,
          connectionTimeoutMillis: 5000,
        },
        { maxWaiting: 20, acquireWarnMs: 0, logger }
      )
    }

    it("a espera na fila loga db.pool_acquire_slow com o pool do instante", async () => {
      const logger = makeTestLogger().loggerFactory.forModule("ApplicationPool")
      const warn = vi.spyOn(logger, "warn")
      const saturated = warnOnEveryAcquire(logger)
      const held = await saturated.connect()
      try {
        const firstQueued = saturated.connect()
        const secondQueued = saturated.connect()
        expect(saturated.waitingCount).toBe(2)

        warn.mockClear()
        await held.query("SELECT pg_sleep(0.2)")
        held.release()

        const first = await firstQueued
        first.release()
        const second = await secondQueued
        second.release()

        const snapshots = warn.mock.calls
          .filter(([msg]) => msg === "db.pool_acquire_slow")
          .map(([, bindings]) => bindings)
        expect(snapshots).toEqual([
          {
            waitedMs: expect.any(Number),
            totalCount: 1,
            idleCount: 0,
            waitingCount: 1,
          },
          {
            waitedMs: expect.any(Number),
            totalCount: 1,
            idleCount: 0,
            waitingCount: 0,
          },
        ])
        // Piso bem abaixo do pg_sleep de propósito: o que importa é que
        // `waitedMs` é a espera real, não zero nem lixo. Colar o piso na
        // duração do sleep põe o relógio do JS para competir com o do Postgres
        // e o caso reprova por 1 ms de arredondamento.
        expect(snapshots.at(0)?.waitedMs).toBeGreaterThanOrEqual(50)
        // O retrato é do instante: aqui a fila já esvaziou e há client ocioso,
        // então `waitingCount: 1` com `idleCount: 0` só pode ter sido lido
        // dentro do callback do pg.
        expect(saturated.waitingCount).toBe(0)
        expect(saturated.idleCount).toBe(1)
      } finally {
        await saturated.end()
      }
    })

    it("as duas formas de connect entregam o tempo de espera ao observador", async () => {
      const measured = new ApplicationPool(
        {
          connectionString: testDatabaseUrl(),
          max: 2,
          connectionTimeoutMillis: 5000,
        },
        { maxWaiting: 20, acquireWarnMs: 500 }
      )
      const waits: number[] = []
      measured.setAcquireObserver((waitedMs) => waits.push(waitedMs))
      try {
        const client = await measured.connect()
        client.release()
        await measured.query("SELECT 1")

        expect(waits).toHaveLength(2)
        expect(waits.every((ms) => ms >= 0)).toBe(true)
      } finally {
        await measured.end()
      }
    })

    it("observador que lança não derruba a aquisição", async () => {
      const logger = makeTestLogger().loggerFactory.forModule("ApplicationPool")
      const warn = vi.spyOn(logger, "warn")
      const measured = new ApplicationPool(
        {
          connectionString: testDatabaseUrl(),
          max: 2,
          connectionTimeoutMillis: 5000,
        },
        { maxWaiting: 20, acquireWarnMs: 500, logger }
      )
      measured.setAcquireObserver(() => {
        throw new Error("histograma quebrado")
      })
      try {
        const result = await measured.query<{ um: number }>("SELECT 1 AS um")
        expect(result.rows.at(0)?.um).toBe(1)
        expect(warn).toHaveBeenCalledWith("db.pool_metrics_failed", {
          err: "histograma quebrado",
        })
      } finally {
        await measured.end()
      }
    })
  })

  describe("idle_in_transaction_session_timeout (T20)", () => {
    /**
     * `env()` real é memoizado e exige WEB_ORIGIN só para caber no Zod — o
     * override de DATABASE_IDLE_IN_TX_TIMEOUT_MS é o que interessa, roteado
     * por `poolConfig()` (mesma função que o boot usa), não escrito à mão na
     * chave crua do driver.
     */
    function envWithIdleInTxTimeout(ms: number): Env {
      return parseEnv({
        ...process.env,
        DATABASE_URL: testDatabaseUrl(),
        WEB_ORIGIN: process.env.WEB_ORIGIN ?? "http://localhost:5173",
        DATABASE_IDLE_IN_TX_TIMEOUT_MS: String(ms),
      })
    }

    function poolWithIdleInTxTimeout(ms: number): ApplicationPool {
      return new ApplicationPool(
        { ...poolConfig(envWithIdleInTxTimeout(ms)), max: 2 },
        { maxWaiting: 20, acquireWarnMs: 500 }
      )
    }

    /**
     * O Postgres derruba a sessão ociosa por conta própria (não espera a
     * próxima query): o driver recebe isso como evento `error` assíncrono no
     * client — por isso o teste espera o evento em vez de dormir um tempo
     * fixo e torcer para o timeout já ter passado.
     */
    function waitClientError(client: PoolClient): Promise<Error> {
      return new Promise((resolve) => client.once("error", resolve))
    }

    it("transação ociosa além do teto é encerrada pelo Postgres, e a próxima query falha alto", async () => {
      const shortIdlePool = poolWithIdleInTxTimeout(200)
      try {
        const client = await shortIdlePool.connect()
        try {
          const killed = waitClientError(client)
          await client.query("BEGIN")
          const err = await killed
          expect(err.message).toMatch(/idle-in-transaction timeout/)
          expect((err as { code?: string }).code).toBe("25P03")

          await expect(client.query("SELECT 1")).rejects.toThrow()
        } finally {
          client.release()
        }
      } finally {
        await shortIdlePool.end()
      }
    })

    it("o client morto pela sessão ociosa não volta íntegro ao pool", async () => {
      const shortIdlePool = poolWithIdleInTxTimeout(200)
      try {
        const client = await shortIdlePool.connect()
        expect(shortIdlePool.totalCount).toBe(1)

        const killed = waitClientError(client)
        await client.query("BEGIN")
        await killed
        await expect(client.query("SELECT 1")).rejects.toThrow()

        client.release()
        expect(shortIdlePool.totalCount).toBe(0)
      } finally {
        await shortIdlePool.end()
      }
    })

    it("sem idle_in_transaction_session_timeout a transação ociosa não é encerrada (controle)", async () => {
      const noTimeoutPool = poolWithIdleInTxTimeout(0)
      try {
        const client = await noTimeoutPool.connect()
        try {
          await client.query("BEGIN")
          await new Promise((resolve) => setTimeout(resolve, 600))
          const result = await client.query<{ um: number }>("SELECT 1 AS um")
          expect(result.rows.at(0)?.um).toBe(1)
          await client.query("COMMIT")
        } finally {
          client.release()
        }
      } finally {
        await noTimeoutPool.end()
      }
    })
  })

  describe("sessão derrubada pelo servidor (#15)", () => {
    const uncaught: unknown[] = []
    const collectUncaught = (err: unknown): void => {
      uncaught.push(err)
    }
    let victim: ApplicationPool
    let warn: MockInstance<AppLogger["warn"]>
    // `Pool` cru, fora da guarda de aquisição aninhada: o caso da transação mata
    // o backend de dentro do `run`, onde um ApplicationPool recusaria a query.
    let killer: Pool

    beforeAll(() => {
      killer = new Pool({ connectionString: testDatabaseUrl(), max: 1 })
    })

    afterAll(async () => {
      await killer.end()
    })

    beforeEach(() => {
      uncaught.length = 0
      process.on("uncaughtException", collectUncaught)
      const logger = makeTestLogger().loggerFactory.forModule("ApplicationPool")
      warn = vi.spyOn(logger, "warn")
      victim = new ApplicationPool(
        {
          connectionString: testDatabaseUrl(),
          max: 1,
          connectionTimeoutMillis: 5000,
        },
        { maxWaiting: 20, acquireWarnMs: 5000, logger }
      )
    })

    afterEach(async () => {
      process.off("uncaughtException", collectUncaught)
      await victim.end()
    })

    // `events.once` não serve aqui: ele assina `error` e rejeita nele, o que
    // esconderia justamente o listener ausente que o caso quer provar.
    function nextEvent<T extends unknown[]>(
      emitter: EventEmitter,
      event: string
    ): Promise<T> {
      return new Promise((resolve) => {
        emitter.once(event, (...args: unknown[]) => {
          resolve(args as T)
        })
      })
    }

    async function backendPid(client: PoolClient): Promise<number> {
      const { rows } = await client.query<{ pid: number }>(
        "SELECT pg_backend_pid() AS pid"
      )
      const pid = rows.at(0)?.pid
      if (pid === undefined) throw new Error("pg_backend_pid sem linha")
      return pid
    }

    async function terminate(pid: number): Promise<void> {
      await killer.query("SELECT pg_terminate_backend($1)", [pid])
    }

    function clientErrorLogs(): unknown[] {
      return warn.mock.calls
        .filter(([msg]) => msg === "db.pool_client_error")
        .map(([, bindings]) => bindings)
    }

    it("client parado no checkout: o processo segue, a próxima query rejeita e o client é destruído", async () => {
      const client = await victim.connect()
      const ended = nextEvent(client, "end")
      const released = nextEvent<[unknown]>(victim, "release")
      await terminate(await backendPid(client))
      await ended

      await expect(client.query("SELECT 1")).rejects.toThrow(/not queryable/)
      client.release()

      const [releaseError] = await released
      expect(releaseError).toMatchObject({ code: "57P01" })
      expect(victim.totalCount).toBe(0)
      expect(clientErrorLogs()).toEqual([{ errName: "error", code: "57P01" }])
      expect(uncaught).toEqual([])
    })

    it("query pendente no client rejeita quando o backend morre", async () => {
      const client = await victim.connect()
      const ended = nextEvent(client, "end")
      const pid = await backendPid(client)
      // O handler entra antes do kill: a query pode rejeitar enquanto o
      // `terminate` ainda espera a resposta, e sem handler isso vira
      // unhandled rejection no vitest.
      const outcome = client
        .query("SELECT pg_sleep(30)")
        .catch((err: unknown) => err)

      await terminate(pid)

      expect(await outcome).toMatchObject({ code: "57P01" })
      await ended
      client.release()
      expect(victim.totalCount).toBe(0)
      expect(clientErrorLogs()).toEqual([{ errName: "Error", code: undefined }])
      expect(uncaught).toEqual([])
    })

    it("transação do TransactionManager falha só para quem a abriu e o pool segue servindo", async () => {
      const victimTxm = new TransactionManager(
        createTestDb(victim),
        makeTestLogger().loggerFactory
      )
      const acquired = nextEvent<[PoolClient]>(victim, "acquire")
      const released = nextEvent<[unknown]>(victim, "release")

      const outcome = await victimTxm
        .run(async () => {
          const [client] = await acquired
          const ended = nextEvent(client, "end")
          await terminate(await backendPid(client))
          await ended
          await victimTxm.getExecutor().execute(sql`SELECT 1`)
        })
        .catch((err: unknown) => err)

      // O drizzle tenta o ROLLBACK no client morto e é esse erro que sobe, com a
      // causa original no `cause`: ainda é uma rejeição comum para o chamador.
      expect(outcome).toMatchObject({
        cause: { message: expect.stringMatching(/not queryable/) },
      })
      const [releaseError] = await released
      expect(releaseError).toMatchObject({ code: "57P01" })
      expect(victim.totalCount).toBe(0)

      const next = await victim.query<{ um: number }>("SELECT 1 AS um")
      expect(next.rows.at(0)?.um).toBe(1)
      expect(uncaught).toEqual([])
    })

    it("client ocioso derrubado é descartado com aviso e a próxima aquisição abre outro", async () => {
      const client = await victim.connect()
      const pid = await backendPid(client)
      client.release()
      const removed = nextEvent(victim, "remove")

      await terminate(pid)
      await removed

      expect(victim.totalCount).toBe(0)
      expect(warn).toHaveBeenCalledWith("db.pool_idle_client_error", {
        errName: "error",
        code: "57P01",
      })
      const next = await victim.connect()
      try {
        expect(await backendPid(next)).not.toBe(pid)
      } finally {
        next.release()
      }
      expect(uncaught).toEqual([])
    })

    it("o listener do checkout sai no release: o client reciclado não acumula listeners", async () => {
      const first = await victim.connect()
      const duringCheckout = first.listenerCount("error")
      first.release()
      const whileIdle = first.listenerCount("error")
      await victim.query("SELECT 1")
      await victim.query("SELECT 1")
      const second = await victim.connect()
      try {
        expect(second).toBe(first)
        expect([
          duringCheckout,
          whileIdle,
          second.listenerCount("error"),
        ]).toEqual([1, 1, 1])
      } finally {
        second.release()
      }
    })
  })
})
