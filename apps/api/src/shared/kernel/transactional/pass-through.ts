// No globalThis, não no módulo: um spec com `vi.resetModules` recarrega o
// decorator e perderia o opt-in feito pelo setup.
const PASS_THROUGH = Symbol.for("platform.transactional.pass-through")

/**
 * Opt-in do tier unitário: sem manager registrado, `@Transactional` executa o
 * método direto, sem transação. Só o setup dos testes unitários chama; em
 * integração isso esconderia um rollback. Devolve a função que desfaz.
 */
export function allowTransactionalPassThrough(): () => void {
  Reflect.set(globalThis, PASS_THROUGH, true)
  return () => {
    Reflect.deleteProperty(globalThis, PASS_THROUGH)
  }
}

export function isTransactionalPassThroughAllowed(): boolean {
  return Reflect.get(globalThis, PASS_THROUGH) === true
}
