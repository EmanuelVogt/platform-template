---
name: frontend-architecture
description: Frontend handbook for apps/web: FSD layers, TanStack Query data layer, routing and access, forms, Golden Rules. Use when writing or reviewing apps/web code or deciding where a component, hook or entity belongs.
---

# Frontend architecture

Quick-read handbook for `apps/web`: React, TanStack Query, React Hook Form + Zod and the
Kubb-generated `@platform/api-client`, organized by Feature-Sliced Design (FSD). The copier
question `web_stack` picks the shell — `vite` (Vite + TanStack Router, the default) or `next`
(Next 16 App Router); both render to `apps/web` and honour the same platform contract
(transport, Zod env, RFC 7807 helper, auth store, `RouteAccess` vocabulary); sections below
describe the Vite shell unless they name Next, and § _Next shell_ holds the deltas.
The template ships a **headless kernel** — transport, router shell, env, RFC 7807 helpers, an
access vocabulary — with no session, login or UI kit (the product picks one); business
features arrive as catalog entries. Contract, transport and routing rules always apply; slice,
form and UI-kit rules apply once the product builds on this stack. Code rules:
[`code-quality`](../code-quality/SKILL.md); tests: [`testing`](../testing/SKILL.md);
backend: [`backend-architecture`](../backend-architecture/SKILL.md); exceptions: ADRs ([`domain-modeling`](../domain-modeling/ADR-FORMAT.md)). The
`feature-sliced-design` skill is the FSD base; this document states the project overrides.

## Layers and segments

| Layer       | Purpose                                           | May import from                     |
| ----------- | ------------------------------------------------- | ----------------------------------- |
| `app/`      | Bootstrap, providers, router, global styles       | every layer                         |
| `pages/`    | Routes; composes widgets, features and entities   | widgets, features, entities, shared |
| `widgets/`  | Reusable composed blocks                          | features, entities, shared          |
| `features/` | One user action (a form, a command)               | entities, shared                    |
| `entities/` | Domain model, one per backend module              | shared                              |
| `shared/`   | Config, libs, stores, UI compositions — no domain | nothing above it                    |

Segments: `ui/` (presentation), `model/` (hooks, stores, local schemas, orchestration), `api/`
(wrappers over generated hooks + query keys), `lib/`, `config/` — create only what the slice
needs. Not every layer is required: the template ships `app/`, `pages/` (home, error,
not-found) and `shared/` (`config/`, `lib/`, `store/`, `test/`); `entities/`, `features/` and
`widgets/` appear when the product or an installed catalog entry needs them, and `shared/` then
grows `ui/` (compositions, `ui/form/`), `types/` (branded ids) and `api/`. An entity never
knows another entity — composition happens in a widget, feature or page.

A catalog entry's web part (`web/core`, `web/react`) follows the raw-web rule so it stays
portable across web stacks: pure TypeScript in `core`, hooks and query options only in `react`,
no component, page or router; the allowlist is in [`catalog.md`](../../../docs/catalog/catalog.md).
`pnpm platform module add` copies it to `apps/web/src/entities/<entry>/`, after which it is an
ordinary entity; route, guard and form integration is the product's job, a recipe in the entry's
README. The app shell (`app/config`, `app/providers`, `app/router`) imports only the transport
client from `@platform/api-client` — no session type, permission or product schema enters it.

## Imports and slice isolation

Import directly from the file that defines the symbol (`@/` alias) — no aggregating `index`
barrels; this overrides FSD's "public API via `index`". Generated code likewise: one symbol per
subpath (`@platform/api-client/hooks/*`, `/zod/*`, `/models/*`), never the package root, never
re-exported by a front file. The only root-level import is the transport client in `app/config/`.

Layer direction and the sibling-slice veto are **lint errors** (`eslint-plugin-boundaries` via
`@workspace/eslint-config/fsd`): a layer imports only from layers below, a sibling slice is an
error, imports inside the same slice are free. The one declared exception is
`entities/*/api/*.keys.ts` — query keys are a public cross-entity surface because cache
invalidation crosses domains (Golden Rule 1). FSD's `@x` folders do not exist here: without
barrels there is nothing to re-export, every other entity-to-entity import is rejected, and a
reference to another entity's id uses a branded type in `shared/types/`. `import-x` covers
ordering, cycles, self-imports and duplicates; no-barrel is review. A JSDoc on an export
consumed outside its slice only when the contract is not obvious from the signature.

## Data layer and state

- The contract truth is the backend Zod; `pnpm contract` regenerates `openapi.json` and the
  Kubb client. Never edit `generated/`; never retype a schema, type or enum that exists there.
- Each entity wraps the api-client tag of its backend module. Wrap when it adds invalidation,
  `select`, a per-endpoint `staleTime`/`gcTime` override or an error mapping; else re-export.
- Query keys in `entities/<resource>/api/<resource>.keys.ts` reuse the keys generated by Kubb:
  a hand-built key misses the hook's cache and invalidation becomes a silent no-op; the `all`
  entry is a label, not a prefix. Every mutation invalidates through the entity's keys.
- `staleTime`: short default in `app/query-client.ts`; lists longer; immutable data `Infinity`.
  Raise it per query; never lower the global defaults (a global `refetchOnWindowFocus: false`
  needs a documented reason). Derived data via `select`; polling via `refetchInterval`, never
  by hand; prefetch on link intent (router preload) and on hover (`prefetchQuery`).
- Transport headers (CSRF, correlation) belong to the api-client interceptor, never to
  operation parameters. `Idempotency-Key` is the caller's: a route that needs dedup exposes the
  header in the contract, the feature wrapper generates one value per manual attempt and reuses
  it on transport retries; only routes with a body are idempotent; the front never reads it.
- A global mutation error surface (toast) is registered with `registerMutationErrorHandler` (`query-client.ts`), never by editing the `QueryClient`; a screen that renders the failure inline opts out with `useMutation({ meta: { inlineError: true } })`.
- State: API data in TanStack Query through the entity; local visual state in
  `useState`/`useReducer`; shared client state (theme, sidebar) in Zustand under
  `shared/store/`; a form being edited in React Hook Form; derived data in `select`; filters,
  pagination and tabs in router search params. Server state never enters a global store: the
  kernel's `auth.store.ts` keeps only the redirect intent and the cross-tab logout channel.

## Bootstrap, transport and errors

`main.tsx` configures the api-client once (`baseURL` from env; `onUnauthorized` clears the
Query cache and navigates to login), persists the last protected location and renders
`AppProviders` (`QueryClientProvider` → cross-tab logout listener → `RouterProvider`). Env is
parsed from `import.meta.env` with Zod in `shared/config/env.ts`, failing fast at boot; `VITE_*`
is read nowhere else. Zod messages are in the product locale via `app/config/zod-locale.ts`, for generated and
local schemas alike. The transport (`packages/api-client/src/client.ts`) is one axios instance:
credentials, repeated-key array params, CSRF double-submit header on mutations, capture of the
`correlationId` from RFC 7807 error bodies. Never configure it from a component; never use
axios directly. The backend answers RFC 7807: branch on the problem `type`, never on status
code or message text — `shared/lib/problem-details.ts` narrows an unknown error (flat or
axios-wrapped) into `type`, `detail`/`title` and extension members. User-facing text never
leaks stack, SQL or paths; the `correlationId` is shown in support and toast surfaces.

## Routing and access control

- Routes are code-based `createRoute` trees in `app/router/`: `shell.tsx` owns the kernel
  routes (root, index redirect, authenticated pathless layout, home), `product-routes.tsx` is
  the product's extension point, `router.tsx` assembles them with default pending, not-found
  and error components. File-based routing is acceptable; `react-router-dom` is not.
- Seams in `shell.tsx`, registered before `createAppRouter`, never by editing the file:
  `registerAppGuard` (session guard), `registerAppLayout(component)` (shell around every
  authenticated screen, home and `productRoutes` included; renders `<Outlet />`) and
  `registerHomePage(component)` (replaces the `/inicio` stub, path unchanged).
- Internal navigation goes through the router — `Link`/`navigate` (Vite) or `next/link` /
  `useRouter` (Next). A raw `<a href>` is only for external URLs (`target="_blank"`),
  `mailto:`, `tel:`, an in-page `#anchor` and `download`: on an internal path it reloads the document, drops the Query cache,
  re-runs the session probe and bypasses intent preload. A presentational component that takes
  `href: string` renders a router-aware anchor (the router's `Link`, or a `shared/ui` wrapper
  around it), never a bare `<a>`. In a component test, render a router-aware anchor with the
  shell's `mockRouter()` (`shared/test/mock-router`), or mount the component under a
  memory-history router — not by swapping the anchor for a raw `<a>` to make the test easy.
- Paths come from `shared/config/routes.ts` (`ROUTES`), never raw strings; keys are English,
  URLs in the product locale. Protected paths form an allowlist; every untrusted destination (stored intent,
  last location) is validated against it — anti open-redirect.
- **`staticData.access` is mandatory on every route**: the augmentation in
  `app/router/access.d.ts` fails the typecheck without it. The vocabulary (`public`,
  `authenticated`, `permission` + key) is `shared/config/route-access.types.ts`; the kernel
  defines the shape only. The guard (a `beforeLoad` on the authenticated layout reading the
  leaf route's `access`) and the `ROUTE_ACCESS` table keyed by `RoutePath` come with the
  catalog entry that owns the session; redirect chain: stored intent → last protected location
  → home, never a loop. A mutable action is gated by a `useCan`-style hook from the session
  entity (review convention); nav items declare a permission; an empty section disappears.
- Code splitting per page: product routes load their page lazily; the initial bundle is app +
  shared + layout. Loading and error states are always handled (route pending component,
  error page whose retry invalidates the loader before resetting).

## Next shell (`web_stack: next`)

Deltas to the Vite shell (FSD mapping, bootstrap, access control): [references/next-shell.md](references/next-shell.md). Read it when `web_stack` is `next`.

## Forms and validation

- `useForm` + `zodResolver`. Form shape equals the API body → the schema from
  `@platform/api-client/zod/*`; it differs (mask, string-to-number, discriminated union) → a
  local schema in `features/<action>/model/` with a `toBody()` transform, and the three-generic
  `useForm<Input, Context, Output>` whenever the schema has `.transform()` or `.coerce.*`.
- One form per entity for create and edit: a single component whose optional entity prop
  selects the mode; title, button and mutation switch on it; a field that exists in one mode
  is disabled in the other. Short form → drawer; long or multi-step → dedicated route.
- Controlled fields are a library in `shared/ui/form/` (`Rhf*`, one per file, generic over
  `FieldValues`, bound via `useController`, error read from `fieldState`). A missing field
  type is added there, never inline in a feature. Never read `field.ref` during render.
  Native date and time inputs are forbidden; the kit's picker components are used instead.
- Money is never free text: masked field, integer minor units in the form, converted at the
  boundary. A form model or editor reused by two or more features is an entity, never a feature.

## Contract enums and selects

- A value that exists in the contract (status, kind, category) is never typed by hand: the
  source is the const generated by Kubb in `@platform/api-client/models/*` (runtime object and
  type), not the zod schema, whose cast leaves `.options` untyped. One descriptor per enum, on
  the owning entity (`entities/<x>/model/<x>-labels.ts`), built with `defineEnum` from
  `shared/lib/`: a product-locale label per value (mandatory), a badge color (optional); the full record
  makes a new contract member break the build. Divergence is `.override()`, a subset is
  `.pick()` — never a second map. Local schemas use `z.enum(generatedConst)`; pure-UI closed
  sets stay local literals. Gate: review.
- A select shows a label, never an id. The kit's `Select` is closed: it takes `items`
  (`{ value, label }` lists, never a record) and renders them itself, so the list on screen and
  the list that resolves the label are the same. A value missing from `items` is resolved by
  whoever owns the data (fetch by id, inject the current option); fallback labels are in the product locale
  text, never the identifier. The raw primitive is lint-restricted; multi-select is separate.

## Where does this go

| You are creating                                          | Put it in                                                                                                                                                  |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain-free primitive (button, input, dialog)             | `shared/ui/`                                                                                                                                               |
| App-specific composition; controlled form field           | `shared/ui/`; `shared/ui/form/` (`Rhf*`)                                                                                                                   |
| Entity component; form model/editor reused by 2+ features | `entities/<resource>/ui/`; `entities/<resource>/` (`model/` + `ui/`)                                                                                       |
| Composed block; user action or form                       | `widgets/<slice>/`; `features/<action>/`                                                                                                                   |
| Route                                                     | `pages/<slice>/` + `app/router/` + `ROUTES`                                                                                                                |
| Hook over one endpoint (+ invalidation)                   | `entities/<resource>/api/`                                                                                                                                 |
| Hook combining 2+ endpoints or UI orchestration           | `features/<action>/model/` or `widgets/<slice>/model/`                                                                                                     |
| Utility; env, paths, access; client store; ids            | `shared/lib/`; `shared/config/`; `shared/store/`; `shared/types/ids.ts`                                                                                    |
| Provider, `QueryClient`, router                           | `app/`                                                                                                                                                     |
| Naming                                                    | kebab-case files; PascalCase components and types; `use*` hooks; `use<Slice>Store`; `<resource>Keys`; `<action>Schema`; default export only in a lazy page |
| Story for a `shared/ui` component or a page               | sibling `<name>.stories.tsx` — `UI/<Comp>`, `Screens/<slice folder>/<ExportedComponent>`                                                                   |

## Golden Rules

Each rule names its gate; the sections above carry the rest.

1. Layer direction and no sibling-slice import. Gate: lint (`boundaries`), `*.keys.ts` the one exception.
2. Deep import from the defining file, no aggregating `index` barrel; api-client by symbol, the package root does not exist. Gate: lint `no-restricted-imports`.
3. `@platform/api-client/hooks/*` only in `entities/<resource>/api/` (`react/` for a catalog entry); `/client` only in `app/`. Gate: lint `no-restricted-imports`.
4. Server state is TanStack Query, never in `useState` or a global store; a mutation invalidates through the entity's keys. Gate: review.
5. Never edit `generated/`; a contract value (schema, enum) is never retyped. Gate: `pnpm contract`, review.
6. Every route declares `staticData.access`. Gate: typecheck.
7. A select shows a label, never an id; form fields come from `shared/ui/form/`. Gate: review.
8. Every `shared/ui` component, every `widgets/<slice>/ui` component and every page has a sibling `*.stories.tsx`; each `shared/ui` and widget component also has a sibling `.md`; raw UI elements stay in `shared/ui`. Gate: `stories-coverage` in `pnpm test`, lint rule `platform/no-raw-ui`; `design-loop` skill.
9. Internal navigation goes through the router (`Link`/`navigate`/`next/link`), never a raw `<a href>` on an internal path. Gate: lint rule `platform/no-raw-internal-anchor`.
