import { DrizzleQueryError } from "drizzle-orm/errors"

// Drizzle 0.45 envolve a falha do driver em DrizzleQueryError: `message` carrega
// o SQL E os valores dos parâmetros ligados ("params: a@b.com,..."), e o objeto
// ainda expõe `.params`. Logar, gravar em coluna ou anexar a span o erro cru
// vaza esses valores. Este é o ponto único que todo sink de erro atravessa.
function isDrizzleQueryError(err: unknown): err is DrizzleQueryError {
  return err instanceof DrizzleQueryError
}

/**
 * Devolve o erro seguro para sair do processo (log, span, `last_error`).
 * `DrizzleQueryError` é desembrulhado para a causa do driver (que não traz os
 * parâmetros); sem causa, vira um Error só com o SQL. Qualquer outro valor
 * passa intacto.
 */
export function sanitizeError(err: unknown): unknown {
  if (!isDrizzleQueryError(err)) {
    return err
  }
  const { cause } = err
  if (cause instanceof Error) {
    return sanitizeError(cause)
  }
  return new Error(`Failed query: ${err.query}`)
}

/** Mensagem segura de qualquer valor lançado, para colunas de texto. */
export function safeErrorMessage(err: unknown): string {
  const safe = sanitizeError(err)
  return safe instanceof Error ? safe.message : String(safe)
}

/** Para `span.recordException`, que exige Error. */
export function safeException(err: unknown): Error {
  const safe = sanitizeError(err)
  return safe instanceof Error ? safe : new Error(String(safe))
}
