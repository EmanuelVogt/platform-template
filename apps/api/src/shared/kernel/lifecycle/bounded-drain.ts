/** Teto do drain no shutdown: abaixo do grace period padrão do orquestrador (30s). */
export const SHUTDOWN_DRAIN_MS = 10_000

/**
 * Espera o trabalho em voo por no máximo `ms`. Devolve `false` se o prazo
 * estourou — o chamador loga e segue o shutdown em vez de pendurar até o SIGKILL.
 */
export async function drainWithin(
  pending: Promise<unknown>,
  ms: number = SHUTDOWN_DRAIN_MS
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      resolve(false)
    }, ms)
  })
  try {
    return await Promise.race([pending.then(() => true as const), deadline])
  } finally {
    clearTimeout(timer)
  }
}
