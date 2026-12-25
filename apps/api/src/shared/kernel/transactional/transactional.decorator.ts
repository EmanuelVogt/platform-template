import { copyMethodMetadata } from "../decorators/copy-method-metadata"
import { NonTransactionalInTransactionError } from "../errors/transaction-scope.errors"

import { isTransactionalPassThroughAllowed } from "./pass-through"
import { hasActiveTransaction } from "./transaction-context"
import {
  getActiveTransactionManager,
  type TxOptions,
} from "./transaction-manager"

type AsyncMethod = (...args: unknown[]) => Promise<unknown>

/**
 * Abre (ou faz join em) uma transação no `TransactionManager` ao redor do
 * método. Manager ausente rejeita (nunca executar em autocommit silencioso), em
 * qualquer ambiente; só o opt-in do setup unitário
 * (`allowTransactionalPassThrough`) executa o método direto.
 */
export function Transactional(opts: TxOptions = {}): MethodDecorator {
  return (_target, propertyKey, descriptor: PropertyDescriptor): void => {
    const original = descriptor.value as AsyncMethod
    descriptor.value = function (
      this: unknown,
      ...args: unknown[]
    ): Promise<unknown> {
      const invoke = (): Promise<unknown> => original.apply(this, args)
      const manager = getActiveTransactionManager()
      if (!manager) {
        if (isTransactionalPassThroughAllowed()) return invoke()
        return Promise.reject(
          new Error(
            `@Transactional sem TransactionManager registrado (onModuleInit não rodou antes de ${String(propertyKey)})`
          )
        )
      }
      return manager.run(invoke, opts)
    }
    copyMethodMetadata(original, descriptor.value as object)
  }
}

/** Açúcar para transação somente-leitura (`SET TRANSACTION READ ONLY`). */
export function ReadOnly(
  opts: Omit<TxOptions, "readOnly"> = {}
): MethodDecorator {
  return Transactional({ ...opts, readOnly: true })
}

/**
 * Declara que o método roda deliberadamente FORA de transação. Existe para o
 * caso em que o corpo embrulha IO externo (stream de storage, upload de
 * imagem): abrir transação — mesmo `@ReadOnly()` — prenderia uma conexão do
 * pool pela duração do IO. O motivo é obrigatório, senão a isenção vira
 * escape hatch silencioso.
 *
 * Também é guarda em runtime: chamado com transação ativa lança
 * `NonTransactionalInTransactionError`, porque o IO seguraria a conexão até o
 * `idle_in_transaction_session_timeout`. É a declaração que o guard de
 * cobertura transacional lê.
 */
export function NonTransactional(reason: string): MethodDecorator {
  if (reason.trim().length === 0) {
    throw new Error("@NonTransactional exige um motivo não vazio")
  }
  return (_target, propertyKey, descriptor: PropertyDescriptor): void => {
    const original = descriptor.value as (...args: unknown[]) => unknown
    descriptor.value = function (this: unknown, ...args: unknown[]): unknown {
      if (hasActiveTransaction()) {
        throw new NonTransactionalInTransactionError(
          String(propertyKey),
          reason
        )
      }
      return original.apply(this, args)
    }
    copyMethodMetadata(original, descriptor.value as object)
  }
}
