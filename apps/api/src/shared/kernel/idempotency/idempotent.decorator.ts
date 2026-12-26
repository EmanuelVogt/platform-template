import { applyDecorators, SetMetadata } from "@nestjs/common"
import { ApiHeader } from "@nestjs/swagger"

import type { Request } from "express"

export const IDEMPOTENT_METADATA = "kernel:idempotent"

export type IdempotentOptions = {
  ttlHours: number
  /**
   * Quem é o chamador numa rota pública (ex.: o token do convite). Sem isto o
   * escopo anônimo é o IP, que muita gente divide atrás de um NAT ou proxy. Só
   * vale sem ator autenticado; vazio ou nulo volta ao IP. Roda antes da
   * validação do DTO: trate `req.body` como `unknown`.
   */
  anonymousScope?: (req: Request) => string | null | undefined
}

/**
 * Marca rota mutável com efeito externo como idempotente.
 *
 * Header `Idempotency-Key` é opcional (modelo Stripe): presente → dedup com
 * replay da resposta original por `ttlHours`; ausente → request segue sem
 * proteção, duplicação fica a cargo de constraint de domínio (ex.: email
 * UNIQUE, token one-time). Também declara o header no OpenAPI — runtime e
 * documentação saem do mesmo decorator e não dessincronizam.
 */
export function Idempotent(opts: IdempotentOptions): MethodDecorator {
  return applyDecorators(
    SetMetadata(IDEMPOTENT_METADATA, opts),
    ApiHeader({
      name: "Idempotency-Key",
      required: false,
      description:
        `Chave única gerada pelo cliente por tentativa (ex.: UUID v4). ` +
        `Reenviar a mesma chave com o mesmo payload devolve a resposta ` +
        `original (replay) por até ${opts.ttlHours}h, sem repetir o efeito — ` +
        `seguro pra retry após timeout. Mesma chave com payload diferente ` +
        `retorna 422. Sem o header, o request executa normalmente, sem dedup.`,
      schema: { type: "string", maxLength: 200 },
    })
  )
}

export const NOT_IDEMPOTENT_METADATA = "kernel:not-idempotent"

/**
 * Decisão explícita de que a rota mutável NÃO usa o store de idempotência.
 * Só metadata (nenhum efeito em runtime); o motivo é obrigatório e lido pelo
 * `idempotency-coverage.spec.ts`, que exige `@Idempotent` ou `@NotIdempotent`
 * em toda rota POST/PUT/PATCH/DELETE. Os dois na mesma rota é erro.
 */
export function NotIdempotent(reason: string): MethodDecorator {
  if (reason.trim() === "") {
    throw new Error("@NotIdempotent exige um motivo não vazio")
  }
  return SetMetadata(NOT_IDEMPOTENT_METADATA, reason)
}
