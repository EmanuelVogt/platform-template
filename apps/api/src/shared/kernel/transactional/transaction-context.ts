import { AsyncLocalStorage } from "node:async_hooks"

import type { DrizzleRootExecutor } from "../../infra/database/drizzle.provider"

export type OnCommitCallback = () => Promise<void> | void

/** Recebe o erro que desfez o escopo onde o callback foi registrado. */
export type OnRollbackCallback = (err: unknown) => Promise<void> | void

export type TxIsolation =
  | "read uncommitted"
  | "read committed"
  | "repeatable read"
  | "serializable"

export type TxScope = {
  executor: DrizzleRootExecutor
  onCommit: OnCommitCallback[]
  onRollback: OnRollbackCallback[]
  /** Nível da tx física; um join não consegue endurecê-lo. */
  isolation: TxIsolation
  readOnly: boolean
  /** Um join falhou: o commit é proibido mesmo que o chamador engula o erro. */
  rollbackOnly: boolean
  /** Tx/savepoint terminou: o executor do escopo já não é utilizável. */
  closed: boolean
  /** Cauda da fila que serializa os savepoints `requires_new` do escopo. */
  savepointTail: Promise<unknown>
}

export function newTxScope(
  executor: DrizzleRootExecutor,
  init: { isolation?: TxIsolation; readOnly?: boolean } = {}
): TxScope {
  return {
    executor,
    onCommit: [],
    onRollback: [],
    isolation: init.isolation ?? "read committed",
    readOnly: init.readOnly ?? false,
    rollbackOnly: false,
    closed: false,
    savepointTail: Promise.resolve(),
  }
}

// Singleton de módulo, não campo de instância do TransactionManager: o pool é
// criado por factory, antes do container do Nest existir, e precisa enxergar a
// mesma transação corrente. `DrizzleRootExecutor` entra só como tipo — import de
// valor criaria o ciclo infra → kernel → infra em runtime.
const storage = new AsyncLocalStorage<TxScope>()

export function currentTxScope(): TxScope | undefined {
  return storage.getStore()
}

export function runInTxScope<T>(scope: TxScope, fn: () => T): T {
  return storage.run(scope, fn)
}

export function hasActiveTransaction(): boolean {
  const scope = storage.getStore()
  return scope !== undefined && !scope.closed
}
