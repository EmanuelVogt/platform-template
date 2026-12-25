// Drizzle 0.45 envolve exceções do driver pg em DrizzleQueryError com o erro
// original em `.cause`. Verificamos o código 23505 nos dois níveis.
export function isUniqueViolation(error: unknown): boolean {
  const has23505 = (v: unknown): boolean =>
    typeof v === "object" && v !== null && "code" in v && v.code === "23505"
  return (
    has23505(error) ||
    (typeof error === "object" &&
      error !== null &&
      has23505((error as { cause?: unknown }).cause))
  )
}

const TRANSIENT_CODES = new Set<unknown>(["40001", "40P01"])
const MAX_CAUSE_DEPTH = 5

/**
 * `serialization_failure` (40001) ou `deadlock_detected` (40P01): o Postgres
 * abortou a transação inteira e reexecutá-la do início pode dar certo.
 */
export function isTransientTransactionError(error: unknown): boolean {
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current !== "object" || current === null) return false
    if ("code" in current && TRANSIENT_CODES.has(current.code)) return true
    current = "cause" in current ? current.cause : undefined
  }
  return false
}
