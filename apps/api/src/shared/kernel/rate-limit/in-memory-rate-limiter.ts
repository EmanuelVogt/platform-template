import { SystemClock } from "../clock/system-clock"

import type { RateLimiter, RateLimitResult } from "./rate-limiter.port"
import type { Clock } from "../clock/clock"

/**
 * Teto de chaves rastreadas. Sem ele a janela local viraria vetor de memória:
 * cada IP/conta novo criaria uma entrada que só sai quando a janela fecha, e
 * nada garante que ela feche antes do processo estourar.
 */
export const MAX_TRACKED_KEYS = 50_000

/**
 * Quantas das entradas mais antigas o despejo examina atrás de uma chave não
 * saturada antes de desistir e despejar a mais antiga.
 */
export const EVICTION_SCAN_LIMIT = 64

interface Entry {
  readonly hits: number[]
  readonly limit: number
  readonly windowMs: number
}

/**
 * Sliding window por instância — mesma aritmética do script Lua do Redis, em
 * JS. É o limiter sem `REDIS_URL` e o fallback enquanto o Redis está fora:
 * N instâncias enforçam N × o limite, o que é aceitável perto de não enforçar
 * nada.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly hits = new Map<string, Entry>()

  constructor(private readonly clock: Clock = new SystemClock()) {}

  /** Chaves com eventos vivos neste instante (observável para provar o teto). */
  get trackedKeys(): number {
    return this.hits.size
  }

  consume(
    key: string,
    limit: number,
    windowSeconds: number
  ): Promise<RateLimitResult> {
    const nowMs = this.clock.now().getTime()
    const windowMs = windowSeconds * 1000
    // Poda em toda chamada: o Lua faz ZREMRANGEBYSCORE 0..now-window, que é
    // inclusivo — só sobrevive quem é estritamente mais novo que a borda.
    const alive = (this.hits.get(key)?.hits ?? []).filter(
      (at) => at > nowMs - windowMs
    )

    if (alive.length < limit) {
      alive.push(nowMs)
      this.touch(key, { hits: alive, limit, windowMs }, nowMs)
      return Promise.resolve({ allowed: true, retryAfterSeconds: 0 })
    }

    this.touch(key, { hits: alive, limit, windowMs }, nowMs)
    // Gate negado não consome slot: a espera é até o evento mais antigo sair
    // da janela, com piso de 1s (o Lua arredonda para cima e nunca devolve 0).
    const oldest = alive[0] ?? nowMs
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - nowMs) / 1000)
    )
    return Promise.resolve({ allowed: false, retryAfterSeconds })
  }

  peek(
    key: string,
    limit: number,
    windowSeconds: number
  ): Promise<RateLimitResult> {
    const nowMs = this.clock.now().getTime()
    const windowMs = windowSeconds * 1000
    const alive = (this.hits.get(key)?.hits ?? []).filter(
      (at) => at > nowMs - windowMs
    )
    if (alive.length < limit) {
      return Promise.resolve({ allowed: true, retryAfterSeconds: 0 })
    }
    const oldest = alive[0] ?? nowMs
    return Promise.resolve({
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((oldest + windowMs - nowMs) / 1000)
      ),
    })
  }

  reset(key: string): Promise<void> {
    this.hits.delete(key)
    return Promise.resolve()
  }

  /** Descarta todo o estado local — usado quando o backend primário volta. */
  clear(): void {
    this.hits.clear()
  }

  /**
   * Regrava a chave no fim da ordem de inserção do Map, para que a primeira
   * entrada seja sempre a menos recentemente tocada. Quando uma chave nova
   * ultrapassaria o teto, despeja uma entrada que já não segura ninguém.
   */
  private touch(key: string, entry: Entry, nowMs: number): void {
    if (entry.hits.length === 0) {
      this.hits.delete(key)
      return
    }
    this.hits.delete(key)
    if (this.hits.size >= MAX_TRACKED_KEYS) {
      this.evictOne(nowMs)
    }
    this.hits.set(key, entry)
  }

  /**
   * Despeja uma chave sem derrubar o teto de ninguém: entre as
   * `EVICTION_SCAN_LIMIT` mais antigas, a primeira só com eventos vencidos;
   * senão a primeira abaixo do próprio limite. Só se todas estiverem
   * saturadas cai na mais antiga. Inundar chaves novas (e-mails aleatórios,
   * muitos IPs) não zera, então, o contador de uma chave já saturada.
   */
  private evictOne(nowMs: number): void {
    let oldestKey: string | undefined
    let unsaturatedKey: string | undefined
    let scanned = 0
    for (const [candidate, entry] of this.hits) {
      if (scanned++ >= EVICTION_SCAN_LIMIT) break
      oldestKey ??= candidate
      const live = entry.hits.filter((at) => at > nowMs - entry.windowMs).length
      if (live === 0) {
        this.hits.delete(candidate)
        return
      }
      if (live < entry.limit) unsaturatedKey ??= candidate
    }
    const victim = unsaturatedKey ?? oldestKey
    if (victim !== undefined) {
      this.hits.delete(victim)
    }
  }
}
