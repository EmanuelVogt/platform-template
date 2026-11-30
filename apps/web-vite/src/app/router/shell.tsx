import {
  HeadContent,
  Outlet,
  createRootRouteWithContext,
  createRoute,
  redirect,
} from "@tanstack/react-router"
import { useEffect } from "react"

import { ErrorPage } from "@/pages/error/ui/error-page"
import { HomePage } from "@/pages/home/ui/home-page"
import { NotFoundPage } from "@/pages/not-found/ui/not-found-page"
import { DEFAULT_APP_NAME, DEFAULT_LOCALE } from "@/shared/config/app-defaults"
import { ROUTES } from "@/shared/config/routes"

import { AppLayout } from "./app-layout"

import type { QueryClient } from "@tanstack/react-query"
import type { ComponentType } from "react"

type RouterContext = { queryClient: QueryClient }

// `import.meta.env` só tipa as chaves conhecidas do Vite; qualquer outra
// (como `VITE_APP_NAME`/`VITE_LOCALE`, abaixo) cai no índice `any` da própria
// lib — este acessor estreita para `string | undefined` no limite da leitura,
// em vez de deixar o `any` vazar para quem chama.
function readEnvString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined
}

// Nome e idioma vêm de `VITE_APP_NAME` / `VITE_LOCALE` — sem default, o produto
// enxerga exatamente o comportamento de hoje (pt-BR, "Platform").
function resolveAppName(): string {
  return readEnvString(import.meta.env.VITE_APP_NAME) ?? DEFAULT_APP_NAME
}

export function resolveLocale(): string {
  return readEnvString(import.meta.env.VITE_LOCALE) ?? DEFAULT_LOCALE
}

export function pageTitle(label?: string): string {
  const appName = resolveAppName()
  return label ? `${label} · ${appName}` : appName
}

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  staticData: { access: { kind: "public" } },
  head: () => ({ meta: [{ title: pageTitle() }] }),
  component: RootDocument,
})

function RootDocument() {
  useEffect(() => {
    document.documentElement.lang = resolveLocale()
  }, [])

  return (
    <>
      <HeadContent />
      <Outlet />
    </>
  )
}

// A raiz não tem tela própria: sempre redireciona. O módulo de identidade troca
// este beforeLoad por um que manda anon para o login.
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: ROUTES.HOME,
  staticData: { access: { kind: "public" } },
  beforeLoad: () => {
    throw redirect({ to: ROUTES.INICIO })
  },
})

// Layout pathless da área logada. O template sobe sem guard — quem exige sessão
// é o módulo de identidade, que instala o beforeLoad via `registerAppGuard`
// (abaixo) e lê o `staticData.access` da rota folha.
export const appLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "authenticated",
  staticData: { access: { kind: "authenticated" } },
  component: AppLayoutSlot,
})

let appLayout: ComponentType = AppLayout

function AppLayoutSlot() {
  const Layout = appLayout
  return <Layout />
}

/**
 * Ponto de extensão: o produto registra aqui a casca (menu, cabeçalho) que
 * envolve toda tela da área logada — inclusive o início e as `productRoutes`.
 * O componente renderiza `<Outlet />`. Registre antes de `createAppRouter`
 * (como `registerAppGuard`); sem registro vale o `AppLayout` do template.
 */
export function registerAppLayout(component: ComponentType): void {
  appLayout = component
}

export type AppGuard = (ctx: {
  queryClient: QueryClient
  pathname: string
}) => void | Promise<void>

/**
 * Ponto de extensão: quem possui a sessão (ex.: o módulo de identidade) registra
 * aqui o guard da área logada. Sem registro, `appLayoutRoute` sobe sem
 * `beforeLoad` — o comportamento de hoje, o template não exige sessão.
 *
 * `RouteApi.update()` só tipa um subconjunto de opções (mudar `beforeLoad` depois
 * da árvore montada altera a inferência de contexto das rotas filhas), mas em
 * runtime é um `Object.assign` puro sobre `route.options`
 * (`@tanstack/router-core/route.js`) — aqui o shape do contexto não muda, só o
 * momento do registro, daí o cast.
 */
export function registerAppGuard(guard: AppGuard): void {
  const update = appLayoutRoute.update as unknown as (options: {
    beforeLoad: (ctx: {
      context: RouterContext
      location: { pathname: string }
    }) => void | Promise<void>
  }) => unknown

  update({
    beforeLoad: (ctx) =>
      guard({
        queryClient: ctx.context.queryClient,
        pathname: ctx.location.pathname,
      }),
  })
}

export type UnauthorizedContext = { url?: string }

let unauthorizedExemption: ((ctx: UnauthorizedContext) => boolean) | undefined

/**
 * Ponto de extensão: quem possui a sessão (ex.: o módulo de identidade) isenta
 * aqui o 401 esperado do próprio probe de sessão — sem registro, todo 401 limpa
 * o cache e manda pro login (comportamento de hoje, ver `main.tsx`).
 */
export function registerUnauthorizedExemption(
  exemption: (ctx: UnauthorizedContext) => boolean
): void {
  unauthorizedExemption = exemption
}

/** Consultado pelo `onUnauthorized` do api-client (`main.tsx`) — `false` sem
 *  registro, o comportamento de hoje. */
export function isUnauthorizedExempt(ctx: UnauthorizedContext): boolean {
  return unauthorizedExemption?.(ctx) ?? false
}

let homePage: ComponentType = HomePage

function HomePageSlot() {
  const Page = homePage
  return <Page />
}

/**
 * Ponto de extensão: o produto substitui aqui a tela de início (`/inicio`,
 * `VITE_ROUTE_INICIO`), que segue dentro do layout registrado. Registre antes
 * de `createAppRouter`; sem registro vale o `HomePage` do template.
 */
export function registerHomePage(component: ComponentType): void {
  homePage = component
}

export const inicioRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: ROUTES.INICIO,
  staticData: { access: { kind: "authenticated" } },
  head: () => ({ meta: [{ title: pageTitle("Início") }] }),
  component: HomePageSlot,
})

export { ErrorPage, NotFoundPage }
