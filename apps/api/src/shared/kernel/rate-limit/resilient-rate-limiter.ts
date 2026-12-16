import { Injectable } from "@nestjs/common"
import { EventEmitter2 } from "@nestjs/event-emitter"

import { type AppLogger, LoggerFactory } from "../logging/logger.factory"

import { InMemoryRateLimiter } from "./in-memory-rate-limiter"

import type { RateLimiter, RateLimitResult } from "./rate-limiter.port"

/** Intervalo entre sondas ao primário enquanto o limiter está degradado. */
export const PROBE_INTERVAL_MS = 5000

/** Payload de `rate-limiter.degraded` — quem escuta registra o início da queda. */
export interface RateLimiterDegradedEvent {
  since: Date
  error: string
}

/**
 * Compõe o limiter primário (Redis) com um fallback local. Quando o primário
 * falha, toda chave segue enforçada pela janela em memória (mesmo limite e
 * janela, por instância) — nunca libera sem teto nem derruba a API junto com o
 * Redis.
 *
 * Um evento por queda, não por request: o primeiro erro depois de um período
 * saudável loga e emite `rate-limiter.degraded`; o primeiro sucesso depois
 * disso descarta o estado local e emite `rate-limiter.recovered`. Descartar é
 * o que evita contagem dobrada — o bucket do Redis já tem a verdade.
 */
@Injectable()
export class ResilientRateLimiter implements RateLimiter {
  private readonly log: AppLogger
  private degradedSince: Date | null = null
  private nextProbeAt = 0

  constructor(
    private readonly primary: RateLimiter,
    private readonly fallback: InMemoryRateLimiter,
    private readonly emitter: EventEmitter2,
    loggerFactory: LoggerFactory
  ) {
    this.log = loggerFactory.forModule("ResilientRateLimiter")
  }

  consume(
    key: string,
    limit: number,
    windowSeconds: number
  ): Promise<RateLimitResult> {
    return this.run(
      () => this.primary.consume(key, limit, windowSeconds),
      () => this.fallback.consume(key, limit, windowSeconds)
    )
  }

  peek(
    key: string,
    limit: number,
    windowSeconds: number
  ): Promise<RateLimitResult> {
    return this.run(
      () => this.primary.peek(key, limit, windowSeconds),
      () => this.fallback.peek(key, limit, windowSeconds)
    )
  }

  async reset(key: string): Promise<void> {
    await this.run(
      () => this.primary.reset(key),
      () => this.fallback.reset(key)
    )
  }

  /**
   * Disjuntor: enquanto degradado, o primário só é tentado de novo a cada
   * `PROBE_INTERVAL_MS` (uma sonda por janela, as demais chamadas vão direto ao
   * fallback). Sem isso, um Redis black-holed custava o `commandTimeout` inteiro
   * em toda requisição.
   */
  private async run<T>(
    viaPrimary: () => Promise<T>,
    viaFallback: () => Promise<T> | T
  ): Promise<T> {
    if (this.degradedSince !== null) {
      if (Date.now() < this.nextProbeAt) {
        return viaFallback()
      }
      this.nextProbeAt = Date.now() + PROBE_INTERVAL_MS
    }
    try {
      const result = await viaPrimary()
      this.markHealthy()
      return result
    } catch (error) {
      this.markDegraded(error)
      return viaFallback()
    }
  }

  private markDegraded(error: unknown): void {
    this.nextProbeAt = Date.now() + PROBE_INTERVAL_MS
    if (this.degradedSince !== null) {
      return
    }
    const since = new Date()
    const message = error instanceof Error ? error.message : String(error)
    this.degradedSince = since
    this.log.warn("rate-limit degradado: limiter primário indisponível", {
      err: message,
    })
    this.emitter.emit("rate-limiter.degraded", {
      since,
      error: message,
    } satisfies RateLimiterDegradedEvent)
  }

  private markHealthy(): void {
    if (this.degradedSince === null) {
      return
    }
    this.degradedSince = null
    // O primário voltou e é a fonte da verdade: manter a janela local somaria
    // ao bucket do Redis e cobraria a mesma tentativa duas vezes.
    this.fallback.clear()
    this.emitter.emit("rate-limiter.recovered")
  }
}
