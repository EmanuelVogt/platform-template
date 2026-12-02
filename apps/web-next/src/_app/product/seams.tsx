"use client"

import { Fragment } from "react"

import type { ComponentType, ReactNode } from "react"

type Slot = ComponentType<{ children: ReactNode }>

let providers: Slot = Fragment
let guard: Slot = Fragment

/** Ponto de extensão: providers de contexto do produto (ex.: sessão), dentro do `QueryClientProvider`. */
export function registerProductProviders(component: Slot): void {
  providers = component
}

/** Ponto de extensão: guard da área protegida; envolve todo o conteúdo, dentro dos providers. */
export function registerAppGuard(component: Slot): void {
  guard = component
}

export function ProductProviders({ children }: { children: ReactNode }) {
  const Providers = providers
  return <Providers>{children}</Providers>
}

export function AppGuard({ children }: { children: ReactNode }) {
  const Guard = guard
  return <Guard>{children}</Guard>
}
