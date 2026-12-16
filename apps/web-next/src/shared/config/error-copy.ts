export type ErrorCopy = { title: string; body: string; retry: string }

export const DEFAULT_ERROR_COPY: ErrorCopy = {
  title: "Algo deu errado",
  body: "Não foi possível carregar esta página. Tente novamente.",
  retry: "Tentar novamente",
}

let resolver: () => ErrorCopy = () => DEFAULT_ERROR_COPY

/**
 * Ponto de extensão: texto da página de erro (ex.: i18n por locale). Chamado em
 * `@/_app/product/register`. O resolver roda no render, então pode ler hooks
 * (`useParams`, contexto de i18n).
 */
export function registerErrorCopy(next: () => ErrorCopy): void {
  resolver = next
}

export function useErrorCopy(): ErrorCopy {
  return resolver()
}
