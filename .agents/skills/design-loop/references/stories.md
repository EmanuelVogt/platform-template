# Stories

CSF3, `tags: ["autodocs"]`, a sibling file `<name>.stories.tsx` next to the component or page.

## Titles

- `UI/<Comp>` for every file under `shared/ui`.
- `Widgets/<Widget>` for `widgets/<slice>/ui`; `Layouts/<Layout>` for the app shell layout.
- `Screens/<slice folder>/<ExportedComponent>` for every page, e.g. `Screens/not-found/NotFoundPage`.
- Every story sets a literal `title`: the catalog generator reads it.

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
- The coverage guard fails `pnpm test` for any `shared/ui` file, `widgets/<slice>/ui` file or
  page without a sibling story, and for any `shared/ui` or widget file without a sibling `.md`.
  It ignores index files, tests, stories, `use-*` hooks and declaration files.
- Stories are excluded from coverage; the components they render are not.
- `pnpm design:catalog` turns the `UI/`, `Widgets/` and `Layouts/` stories into
  `docs/design/catalog.md`; `pnpm test` fails when it is stale, naming the command.
