import { DomainError } from "./domain.error"
import { problemType } from "./problem-type"

// 403 é transversal (authz do kernel), então o `type` público é único e sem
// namespace de módulo — não redeclarar por módulo (trava em error-namespace.spec).
export class ForbiddenError extends DomainError {
  readonly status = 403
  readonly type = problemType("forbidden")

  constructor(detail?: string) {
    super("Acesso negado", detail)
  }
}
