# Proposal

The run preview is code: `.ca-plans/<slug>/design/proposal.stories.tsx`. Storybook lists it
under `Proposals/` (the glob exists only when `.ca-plans` does); `pnpm design:proposals` renders
every proposal story and fails when one throws. A proposal may import any web dependency, e.g. the icon library.

## End of life

A proposal lives from the brief gate to run-level Done. The closeout deletes
`design/*.stories.tsx` (and helpers only they import); the `AC-<nn>.png` stay. After Done the
truth is the `Screens/` stories; the `proposal-retired` hook blocks Done while one remains.

## Titles

- `Proposals/<Run label>/AC-<nn> · <screen> · <state>`: one per acceptance criterion that shows UI,
  one story per state. Overlays (dialog, popover, menu) are drawn open.
- `<Run label>` is the brief's `Label:` line: a short human name in the product's UI language
  ("Layout Base"), never the slug. The slug stays in the file path; citations resolve by path.
- The same `AC-<nn>` names the PNG `.ca-plans/<slug>/design/AC-<nn>.png`.

## Compose, do not redraw

- Import the real components from the catalog; render them inside the `Layouts/` shell so the
  screen shows with its header and sidebar.
- A component that does not exist yet is drafted inline as `Draft<Name>` in the proposal file.
  No parallel HTML kit: a draft becomes real in the build, with story and `.md`.
- A modified screen renders "Atual | Proposto" side by side: the current `Screens/` story
  beside the proposed one.
- Network data comes from `parameters.msw`; `parameters.route` sets the path.

## Inventory

The brief lists every component the run touches, one line each:

| Kind     | Meaning                                                              |
| -------- | -------------------------------------------------------------------- |
| reused   | exists in the catalog, used as is                                    |
| modified | exists, changes (its `.md` and stories change too)                   |
| new      | a `Draft*` in the proposal; becomes a component with story and `.md` |

## Snapshot

One PNG per proposal story, captured with the harness's browser tool from the running
Storybook. The brief gate shows the PNGs and the story links. No browser tool: links only,
stated plainly. The reviewer later compares each `Screens/` story with its PNG.
