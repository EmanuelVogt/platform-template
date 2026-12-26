import { Inject, Injectable, Optional, type OnModuleInit } from "@nestjs/common"
import { sql } from "drizzle-orm"

import {
  DRIZZLE,
  type DrizzleDb,
  type DrizzleExecutor,
} from "../../infra/database/drizzle.provider"
import { RequestContext } from "../context/request-context"
import { isTransientTransactionError } from "../database/pg-errors"
import {
  describeCaller,
  NestedAcquisitionError,
} from "../errors/nested-acquisition.error"
import {
  TransactionClosedError,
  TransactionOptionsConflictError,
  TransactionRollbackOnlyError,
} from "../errors/transaction-scope.errors"
import { type AppLogger, LoggerFactory } from "../logging/logger.factory"

import {
  currentTxScope,
  hasActiveTransaction,
  newTxScope,
  runInTxScope,
  type OnCommitCallback,
  type OnRollbackCallback,
  type TxIsolation,
  type TxScope,
} from "./transaction-context"

export type IsolationLevel = TxIsolation

const ISOLATION_RANK: Record<IsolationLevel, number> = {
  "read uncommitted": 0,
  "read committed": 1,
  "repeatable read": 2,
  serializable: 3,
}

export type TxOptions = {
  isolation?: IsolationLevel
  readOnly?: boolean
  propagation?: "required" | "requires_new"
}

const MAX_ATTEMPTS = 3

let activeManager: TransactionManager | null = null

/**
 * Registry estático: decorator de método (`@Transactional`) não passa pela DI
 * do Nest, então alcança o manager por aqui. Populado no `onModuleInit`.
 */
export function getActiveTransactionManager(): TransactionManager | null {
  return activeManager
}

function setActiveManager(manager: TransactionManager | null): void {
  activeManager = manager
}

function assertNotStricter(existing: TxScope, opts: TxOptions): void {
  if (
    opts.isolation !== undefined &&
    ISOLATION_RANK[opts.isolation] > ISOLATION_RANK[existing.isolation]
  ) {
    throw new TransactionOptionsConflictError(
      `isolation "${opts.isolation}"`,
      `"${existing.isolation}"`
    )
  }
  if (opts.readOnly === true && !existing.readOnly) {
    throw new TransactionOptionsConflictError(
      "readOnly",
      "de leitura e escrita"
    )
  }
}

@Injectable()
export class TransactionManager implements OnModuleInit {
  private readonly log: AppLogger

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    loggerFactory: LoggerFactory,
    // @Optional: em prod o Nest injeta o singleton global (ContextModule);
    // construção manual em teste (sem container) chega undefined e o carimbo de
    // contexto é pulado sem erro. NÃO tipar como união (`RequestContext | null`):
    // o emitDecoratorMetadata viraria `Object` e o Nest não resolveria o provider.
    @Optional() private readonly requestContext?: RequestContext
  ) {
    this.log = loggerFactory.forModule("TransactionManager")
  }

  // Registro INTENCIONALMENTE sem desregistro no shutdown: onModuleDestroy
  // roda ANTES do onApplicationShutdown dos dispatchers (fases do Nest), então
  // desregistrar aqui faria o @Transactional dos handlers rejeitar durante o
  // drain do outbox. O singleton morre com o processo (prod) ou com o module registry do runner.
  onModuleInit(): void {
    setActiveManager(this)
  }

  getExecutor(): DrizzleExecutor {
    const scope = currentTxScope()
    if (!scope) return this.db
    if (scope.closed) throw new TransactionClosedError()
    return scope.executor
  }

  /**
   * Executor da raiz para escrita que precisa ficar fora de qualquer transação.
   * Com transação ativa lança em qualquer ambiente: uma segunda conexão pedida
   * de dentro de uma tx esgota o pool. A saída é gravar na própria tx
   * (`getExecutor`), abrir `requires_new` (SAVEPOINT, mesma conexão) ou adiar
   * com `onCommit`/`onRollback`.
   */
  outsideTransaction(): DrizzleExecutor {
    if (hasActiveTransaction()) {
      throw new NestedAcquisitionError(describeCaller())
    }
    return this.db
  }

  isInTransaction(): boolean {
    return hasActiveTransaction()
  }

  /** Empilha callback executado após o COMMIT do escopo atual. */
  onCommit(cb: OnCommitCallback): void {
    const scope = currentTxScope()
    if (!scope) {
      throw new Error("onCommit exige uma transação aberta")
    }
    if (scope.closed) throw new TransactionClosedError()
    scope.onCommit.push(cb)
  }

  /**
   * Empilha callback para o caso de o escopo atual ser desfeito: o lugar do
   * registro que precisa sobreviver ao rollback (ex.: auditoria da tentativa
   * que falhou). Roda uma vez, fora de qualquer transação e com a conexão já
   * devolvida, então `outsideTransaction()` e `run` funcionam dentro dele.
   * Tentativa que será reexecutada (40001/40P01) não dispara; `requires_new`
   * desfeito dispara quando a raiz terminar, com commit ou rollback.
   */
  onRollback(cb: OnRollbackCallback): void {
    const scope = currentTxScope()
    if (!scope) {
      throw new Error("onRollback exige uma transação aberta")
    }
    if (scope.closed) throw new TransactionClosedError()
    scope.onRollback.push(cb)
  }

  /**
   * Abre a transação ou entra na corrente. Ao abrir, 40001 e 40P01 reexecutam
   * `fn` do início, até três tentativas: efeito fora do banco dentro de `fn`
   * se repete, então vai para `onCommit`, que só roda na tentativa que termina
   * sem erro.
   */
  async run<T>(fn: () => Promise<T>, opts: TxOptions = {}): Promise<T> {
    const existing = currentTxScope()
    if (existing?.closed) throw new TransactionClosedError()
    if (existing) assertNotStricter(existing, opts)

    if (existing && opts.propagation !== "requires_new") {
      try {
        return await fn()
      } catch (err) {
        // O chamador pode engolir o erro; sem a marca a tx externa commitaria
        // a escrita parcial do join (ou o servidor responderia ROLLBACK ao
        // COMMIT de uma tx abortada e o onCommit dispararia mesmo assim).
        existing.rollbackOnly = true
        throw err
      }
    }

    if (existing) return this.runSavepoint(existing, fn)

    for (let attempt = 1; ; attempt += 1) {
      const scope = newTxScope(this.db, {
        isolation: opts.isolation,
        readOnly: opts.readOnly,
      })
      try {
        return await this.runRoot(scope, fn)
      } catch (err) {
        if (attempt >= MAX_ATTEMPTS || !isTransientTransactionError(err)) {
          await this.runOnRollback(scope.onRollback, err)
          throw err
        }
        this.log.warn("transaction.retry", { attempt, err })
      }
    }
  }

  private async runRoot<T>(scope: TxScope, fn: () => Promise<T>): Promise<T> {
    let result: T
    try {
      result = await this.db.transaction(
        async (tx) => {
          await this.applyAuditContext(tx)
          scope.executor = tx
          const value = await runInTxScope(scope, fn)
          if (scope.rollbackOnly) throw new TransactionRollbackOnlyError()
          // Erro de query engolido em `fn` já abortou a tx, e o Postgres responde
          // ROLLBACK ao COMMIT sem erro: a sonda falha (25P02) no lugar dele.
          if (!scope.readOnly) await tx.execute(sql`SELECT 1`)
          return value
        },
        {
          isolationLevel: scope.isolation,
          accessMode: scope.readOnly ? "read only" : "read write",
        }
      )
    } finally {
      scope.closed = true
    }
    await this.runOnCommit(scope.onCommit)
    return result
  }

  /**
   * `requires_new` aninhado: SAVEPOINT na conexão da tx externa. O drizzle
   * nomeia o savepoint pela profundidade, então irmãos paralelos colidiriam em
   * `sp1` (o rollback de um desfaria o do outro): serializa por escopo-pai.
   */
  private async runSavepoint<T>(
    parent: TxScope,
    fn: () => Promise<T>
  ): Promise<T> {
    const previous = parent.savepointTail
    let release: () => void = () => undefined
    parent.savepointTail = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous.catch(() => undefined)
    try {
      if (parent.closed) throw new TransactionClosedError()
      const scope = newTxScope(parent.executor, parent)
      let nested: T
      try {
        nested = await parent.executor.transaction(async (tx) => {
          scope.executor = tx
          const value = await runInTxScope(scope, fn)
          if (scope.rollbackOnly) throw new TransactionRollbackOnlyError()
          return value
        })
      } catch (err) {
        // Já desfeito, qualquer que seja o fim da tx externa: entra nas duas
        // filas do pai, e só uma delas roda.
        for (const cb of scope.onRollback) {
          parent.onCommit.push(() => cb(err))
          parent.onRollback.push(() => cb(err))
        }
        throw err
      } finally {
        scope.closed = true
      }
      // O savepoint ainda morre se a tx externa der rollback — defere os
      // callbacks ao fim real do escopo pai em vez de disparar aqui.
      parent.onCommit.push(...scope.onCommit)
      parent.onRollback.push(...scope.onRollback)
      return nested
    } finally {
      release()
    }
  }

  /**
   * Carimba o contexto do ator na tx física (GUC transaction-scoped) para a
   * trigger genérica de auditoria lê-lo em `app.audit_ctx`. Sem contexto de
   * request (boot hook, script sem store) o setting fica ausente e a trilha
   * grava a linha com origin `unknown` — nunca cega.
   */
  private async applyAuditContext(tx: DrizzleExecutor): Promise<void> {
    const store = this.requestContext?.tryGet()
    if (!store) return
    const payload = JSON.stringify({
      actor_user_id: store.actor?.id ?? null,
      correlation_id: store.correlationId,
      origin: store.origin,
    })
    await tx.execute(sql`SELECT set_config('app.audit_ctx', ${payload}, true)`)
  }

  private async runOnCommit(callbacks: OnCommitCallback[]): Promise<void> {
    for (const cb of callbacks) {
      try {
        await cb()
      } catch (err) {
        // Pós-commit: a tx já persistiu. Falha de hook não desfaz o commit.
        this.log.error("transaction.on_commit_failed", { err })
      }
    }
  }

  private async runOnRollback(
    callbacks: OnRollbackCallback[],
    cause: unknown
  ): Promise<void> {
    for (const cb of callbacks) {
      try {
        await cb(cause)
      } catch (err) {
        // O chamador precisa receber o erro que desfez a tx, não o do hook.
        this.log.error("transaction.on_rollback_failed", { err })
      }
    }
  }
}
