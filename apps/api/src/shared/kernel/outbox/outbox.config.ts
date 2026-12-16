/**
 * Orçamento de retry: o backoff é `min(2^attempts s, 1h) + jitter`, então o
 * teto de 1h só é alcançado na tentativa 12 (2^12 s). Com 14 tentativas a
 * linha ainda passa por duas esperas de 1h antes do dead-letter: uma
 * indisponibilidade de ~3h (deploy do consumidor, provedor fora) se recupera
 * sozinha em vez de virar replay manual. `OUTBOX_MAX_ATTEMPTS` ajusta.
 */
export const DEFAULT_MAX_ATTEMPTS = 14

/**
 * Teto de um handler. Abaixo da lease (60s): um handler que passa disso é
 * tratado como falha (retry/backoff) e libera o dispatcher em vez de prender
 * a réplica inteira. O handler pendurado não é cancelável em JS — ele segue em
 * background, por isso o consumer dedupe por `markIfNew`.
 */
export const DEFAULT_HANDLER_TIMEOUT_MS = 30_000
