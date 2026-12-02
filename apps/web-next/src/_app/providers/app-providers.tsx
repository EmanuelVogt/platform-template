"use client"

import { QueryClientProvider } from "@tanstack/react-query"

import { setupApiClient } from "@/_app/config/api-client"
import { queryClient } from "@/_app/config/query-client"
import { handleUnauthorized } from "@/_app/config/unauthorized"
import { env } from "@/shared/config/env"

import { CrossTabLogout } from "./cross-tab-logout"

import type { ReactNode } from "react"

setupApiClient({ baseURL: env.apiUrl, onUnauthorized: handleUnauthorized })

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <CrossTabLogout>{children}</CrossTabLogout>
    </QueryClientProvider>
  )
}
