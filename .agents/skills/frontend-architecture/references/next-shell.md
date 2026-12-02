# Next shell (`web_stack: next`)

- **FSD mapping.** `src/_app/` is the application shell (config, providers, layout) — the Vite
  `app/` equivalent, and equally domain-free; `src/_pages/<slice>/ui/` is route content, the
  Vite `pages/<slice>/` equivalent. `widgets/`, `features/`, `entities/` and `shared/` keep the
  same layers, import direction and lint policy.
- **`app/` is App Router casing only.** `app/layout.tsx`, `page.tsx`, `error.tsx`,
  `not-found.tsx` and nested routes are one-line re-exports
  (`export { default, metadata } from "@/_pages/<slice>/ui/<slice>-page"`) with no logic of
  their own. One file per route re-exporting a single module is not a barrel — the aggregating
  `index` ban is unchanged.
- **Bootstrap.** `src/_app/config/api-client.ts` exposes `setupApiClient` (the body of the Vite
  `configureApiClient`) and `src/_app/config/query-client.ts` the `QueryClient` with the same
  defaults. `src/_app/providers/app-providers.tsx` (`"use client"`) calls `setupApiClient` once
  at module scope (a 401 clears the cache and hard-navigates to login unless `registerUnauthorizedExemption` exempts it) and mounts `QueryClientProvider` + `CrossTabLogout`. Env is parsed from
  `process.env` (`NEXT_PUBLIC_API_URL`) with Zod in `shared/config/env.ts`, failing fast at boot.
  `next.config.ts`: `output: "standalone"`, `reactStrictMode: true`.
- **Access control.** Same single source, `shared/config/route-access.ts`: a `ROUTE_ACCESS`
  table keyed by `RoutePath`. `AccessGuard` (`src/_app/layout/access-slot.tsx`, `"use client"`)
  wraps `children` in `src/_app/layout/root-layout.tsx` (`AppProviders → ProductShell →
AccessGuard → children`) (a no-op the identity entry replaces). There is no `staticData` or
  module augmentation in the App Router, so a route missing from the table is not a typecheck
  error: `resolveRouteAccess(pathname)` returns `{ kind: "authenticated" }` for an unknown path
  — **fail-closed**, matching AD-017. `can(user, key)` / `useCan()` and nav follow the Vite
  convention, from the session entity of the installed identity entry.
- Code splitting is automatic per route; catalog entries are untouched by the choice (AD-018).
