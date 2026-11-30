# Storybook and the Design System

The Design System (DS) is code plus repo Markdown. Every `shared/ui` component,
`widgets/<slice>/ui` component and page has a sibling `*.stories.tsx`; every `shared/ui` and
widget component also has a sibling `.md`. Storybook is the prototype of all of it. The
conventions for agents live in the `design-loop` skill.

## Run

- `pnpm --filter web storybook` opens Storybook for the web app.
- `pnpm --filter web storybook:build` builds the static site (`storybook-static/`, git-ignored).
- The preview loads the app's own styles and a `QueryClient`. A page story routes through an
  in-memory router; `parameters.route` sets its path.

## Menu

`Design System/Overview` (one section per `docs/design/**/*.md`, README first), `UI/<Comp>`
(`shared/ui`), `Widgets/<Widget>`, `Layouts/<Layout>` (the app shell),
`Screens/<slice>/<Page>`, `Proposals/<Run label>/AC-<nn> · <screen> · <state>`. Atomic Design is
menu vocabulary only; folders stay FSD.

## Docs model

- Brand book: `docs/design/README.md` (product-owned) and optional `docs/design/patterns/*.md`.
- Component doc: `<name>.md` beside `<name>.tsx`. The docs page shows it above props and
  stories, found through the story file's path. Sections: when to use, when not, variants and
  states, content and a11y, do/don't.
- Catalog: `pnpm design:catalog` writes `docs/design/catalog.md`, one line per `UI/`,
  `Widgets/` and `Layouts/` entry. `pnpm test` fails when it is stale and names the command. <!-- audience-contract: docs/design/catalog.md — gerado pelo produto -->

## Write a story

CSF3, `tags: ["autodocs"]`, title `UI/<Comp>` for `shared/ui`, `Widgets/<Widget>`,
`Layouts/<Layout>` and `Screens/<slice folder>/<ExportedComponent>` for pages (e.g.
`Screens/not-found/NotFoundPage`). Every story sets a literal `title`. One story per variant,
plus the states that apply (default, loading, empty, error, disabled), an `asChild` story when
supported and a `defaultOpen` story for every overlay. Network data comes from `parameters.msw`.

## Smoke and guard

`stories.smoke.test.tsx` renders every story in jsdom as part of `pnpm test`; a story that
throws fails the run. `stories-coverage.spec.ts` fails the run when a `shared/ui` file, a
`widgets/<slice>/ui` file or a page has no sibling story, or when a `shared/ui` or widget file
has no sibling `.md`. It ignores index files, tests, stories, `use-*` hooks and declaration
files. Stories are excluded from coverage; the components they render count.
An interactive story carries a `play` that clicks or types and asserts, watched step by step in
the Storybook Interactions panel; `pnpm test` and CI never run it.

## Lint

Rule `platform/no-raw-ui` flags raw `button`, `input`, `select`, `textarea` and literal colors
(hex, rgb, hsl) in `src/**/*.tsx` outside `shared/ui`, tests and specs. It stays inactive while
`src/shared/ui` holds no component, so kit-less products are green.

## Proposals

A UI run drafts its screens in `.ca-plans/<slug>/design/proposal.stories.tsx`, listed under
`Proposals/` (no `.ca-plans`, no entries, no error). `pnpm design:proposals` renders every
proposal story and fails when one throws; with none it exits 0. Tailwind v4 does not scan
`.ca-plans`: add `@source "../../../../.ca-plans";` (the repo-root folder, from
`src/app/styles.css`) to the app's stylesheet, or proposal classes are missing.
`styles.test.ts` (web `shared/test`) fails on a wrong path.

## Product seams

The product customizes Storybook through two files in the app's `.storybook/` folder, both
no-ops, never overwritten by `copier update`. It never edits `preview.tsx`, `manager.ts` or
`main.ts`.

- `preview.product.tsx`: `productDecorators` (providers, fonts) and `productParameters`,
  deep-merged over the template's so `docs.page` stays. Set `docs.theme` for the docs pages,
  or `backgrounds`, `viewport`, `layout`. A seam exporting only `productDecorators` still works.
- `manager.product.ts`: `productManagerConfig`, passed to `addons.setConfig` by `manager.ts`.
  Set `theme` for the sidebar and toolbar.
