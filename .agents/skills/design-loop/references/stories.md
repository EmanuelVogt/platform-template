# Stories

CSF3, `tags: ["autodocs"]`, a sibling file `<name>.stories.tsx` next to the component or page.

## Titles

- `UI/<Comp>` for every file under `shared/ui`.
- `Screens/<slice folder>/<ExportedComponent>` for every page, e.g. `Screens/not-found/NotFoundPage`.
- Every story sets a literal `title` (`pnpm design:build` fails on a `shared/ui` story without one).

## What to cover

- One story per variant of the component, plus the states that apply: default, loading, empty,
  error, disabled.
- A story for `asChild` when the component supports it.
- A `defaultOpen` story for every overlay (dialog, popover, menu, tabs panel), so the content
  renders and counts toward coverage.
- Network data comes from `parameters.msw` (a handler array or `{ handlers }`); a page story
  sets `parameters.route` when it needs a path.
- A `render` function for compound components (Dialog, Tabs, Table): args alone render blank.
- An interactive story carries a `play` (it clicks or types, then asserts), watched in the Storybook
  Interactions panel; `pnpm test` and CI never run it.

## Why they must exist

- The smoke test renders every story in jsdom; a story that throws fails `pnpm test`.
- The coverage guard fails `pnpm test` for any `shared/ui` file or page without a sibling story.
  It ignores index files, tests, stories, `use-*` hooks and declaration files.
- Stories are excluded from coverage; the components they render are not.
- `pnpm design:build` turns each `UI/<Comp>` story into a DS preview, so a missing or blank
  story is a missing or blank DS card.
