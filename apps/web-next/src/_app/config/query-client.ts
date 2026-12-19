import { MutationCache, QueryClient } from "@tanstack/react-query"

import type { Mutation } from "@tanstack/react-query"

export type MutationErrorHandler = (
  error: Error,
  mutation: Mutation<unknown, unknown>
) => void

let mutationErrorHandler: MutationErrorHandler | undefined

/**
 * Ponto de extensão: superfície global de erro de mutation (ex.: toast). Sem
 * registro, nada acontece. A tela que mostra a falha inline isenta a mutation
 * com `useMutation({ meta: { inlineError: true } })`.
 */
export function registerMutationErrorHandler(
  handler: MutationErrorHandler | undefined
): void {
  mutationErrorHandler = handler
}

export const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (mutation.meta?.inlineError === true) return
      mutationErrorHandler?.(error, mutation)
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
  },
})
