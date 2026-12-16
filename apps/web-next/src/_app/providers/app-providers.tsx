"use client"

import { QueryClientProvider } from "@tanstack/react-query"

import { setupApiClient } from "@/_app/config/api-client"
import { queryClient } from "@/_app/config/query-client"
import { handleUnauthorized } from "@/_app/config/unauthorized"
import { AppGuard, ProductProviders } from "@/_app/product/seams"
import { env } from "@/shared/config/env"

import "@/_app/product/register"

import { CrossTabLogout } from "./cross-tab-logout"

import type { ReactNode } from "react"

setupApiClient({
  baseURL: env.apiUrl,
  onUnauthorized: handleUnauthorized,
  cookiePrefix: process.env.NEXT_PUBLIC_COOKIE_PREFIX,
})

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ProductProviders>
        <CrossTabLogout>
          <AppGuard>{children}</AppGuard>
        </CrossTabLogout>
      </ProductProviders>
    </QueryClientProvider>
  )
}
