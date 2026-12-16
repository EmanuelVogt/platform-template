import { OnEvent } from "@nestjs/event-emitter"

/**
 * Registra um handler de evento ENTREGUE PELO OUTBOX. Um `@OnEvent` cru
 * suprime os erros do handler (`suppressErrors` é `true` por padrão): o
 * `emitAsync` do dispatcher resolve, a linha vira `published_at` e o evento se
 * perde sem retry nem dead-letter. Aqui o erro sobe até o dispatcher, que
 * conta a tentativa, aplica o backoff e, esgotado o orçamento, move a linha
 * para `outbox_dead`. Todo handler de `event-handlers/` usa este decorator
 * (guard: `event-handler-conformance.spec.ts`).
 */
export function OnOutboxEvent(eventName: string): MethodDecorator {
  return OnEvent(eventName, { suppressErrors: false })
}
