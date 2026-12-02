export interface RateLimitResult {
  allowed: boolean
  /** Segundos até liberar (0 quando allowed). */
  retryAfterSeconds: number
}

/**
 * Porta de rate-limit do kernel. Chaves são strings opacas — quem chama decide
 * o eixo (ip, conta, rota). Fica no kernel porque guard, login e upload
 * compartilham o mesmo seam; nenhum módulo de domínio é dono dele.
 */
export interface RateLimiter {
  consume(
    key: string,
    limit: number,
    windowSeconds: number
  ): Promise<RateLimitResult>
  /** Lê o bucket sem consumir slot: `allowed` é "ainda abaixo do limite". */
  peek(
    key: string,
    limit: number,
    windowSeconds: number
  ): Promise<RateLimitResult>
  reset(key: string): Promise<void>
}

/** Metadata de `@RateLimit`: o par limite/janela da rota. */
export interface RateLimitConfig {
  limit: number
  windowSeconds: number
}

export const RATE_LIMITER: unique symbol = Symbol("RateLimiter")
