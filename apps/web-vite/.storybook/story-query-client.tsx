import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useMemo, type ReactNode } from "react"

/** QueryClient isolado por story: sem retry e sem cache compartilhado entre stories. */
export function StoryQueryClient({ children }: { children: ReactNode }) {
  const client = useMemo(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, gcTime: 0 },
          mutations: { retry: false },
        },
      }),
    []
  )
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
