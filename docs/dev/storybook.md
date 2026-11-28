# Storybook and the Design System

Every `shared/ui` component and every page has a sibling `*.stories.tsx`. Stories are the
component contract: Storybook shows them, Vitest renders them, and the Design System (DS)
is generated from them. The conventions for agents live in the `design-loop` skill.

## Run

- `pnpm --filter web storybook` opens Storybook for the web app.
- `pnpm --filter web storybook:build` builds the static site (`storybook-static/`, git-ignored).
- The preview loads the app's own styles and a `QueryClient`. A page story routes through an
  in-memory router; `parameters.route` sets its path.

## Write a story

CSF3, `tags: ["autodocs"]`, title `UI/<Comp>` for `shared/ui` and
`Screens/<slice folder>/<ExportedComponent>` for pages (e.g. `Screens/not-found/NotFoundPage`).
Every story sets a literal `title` (`pnpm design:build` fails on a `shared/ui` story without one).
One story per variant, plus the states that apply
(default, loading, empty, error, disabled), an `asChild` story when supported and a
`defaultOpen` story for every overlay. Network data comes from `parameters.msw`.

## Smoke and guard

`stories.smoke.test.tsx` renders every story in jsdom as part of `pnpm test`; a story that
throws fails the run. `stories-coverage.spec.ts` fails the run when a `shared/ui` file or a
page has no sibling story. It ignores index files, tests, stories, `use-*` hooks and
declaration files. Stories are excluded from coverage; the components they render count.
An interactive story carries a `play` that clicks or types and asserts, watched step by step in
the Storybook Interactions panel; `pnpm test` and CI never run it.

## Product seams

The product customizes Storybook through `preview.product.tsx` in the app's `.storybook/`
folder (providers, decorators, theme), which ships as a no-op and is never overwritten by
`copier update`. It never edits `preview.tsx` or `main.ts`.

## Design System

`pnpm design:build` generates `.design-system/` from the stories and the app's styles: a
component bundle, its types, one preview per `UI/<Comp>` story, design tokens and a README.
It is a build output: never committed, never hand-edited. Publishing it to the designer's
canvas is the `design-loop` skill's job at the end of a UI run; the DS URL and the canvas
naming live in [`docs/design/README.md`](../design/README.md).

Components the canvas mounts stay in the API React 18 and 19 share (no `use`,
`useActionState`, `useOptimistic`, `useFormStatus`); the build warns naming the import.
