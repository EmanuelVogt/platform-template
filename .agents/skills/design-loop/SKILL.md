---
name: design-loop
description: Design loop for UI work — Storybook stories as the component contract, the generated Design System bundle, the Design canvas and its publish. Use when a brief or task touches UI (a page, a shared/ui component, a screen from a design), when handing a screen to the designer, or when publishing the Design System after UI changed.
---

# Design loop

Stories are the component contract and the Design System (DS) is generated from them. The loop
is kit-agnostic: it works with whatever UI kit the product chose.

## Trigger

A run is a UI run when its brief adds or changes a page or a `shared/ui` component. Non-UI runs
never read this skill. The DS publish needs a UI kit (at least one `shared/ui` component); with
none, skip the publish and the canvas steps and say so in the closeout.

## The loop

1. **Canvas.** The designer builds a canvas named `<product> · <slug>` (the product's name, the
   run's slug) with one artboard per acceptance criterion that shows UI. Overlays (dialog,
   popover, menu) are drawn static inside their artboard. Payload and rules:
   [designer-payload.md](references/designer-payload.md).
2. **Cite.** The brief names the canvas on a `Design:` line; each task that implements a screen
   carries `Design ref:` (the artboard) and `Stories:` (the story ids it must deliver).
3. **Save.** Each cited `.dc.html` is saved under `.ca-plans/<slug>/design/` so workers that
   cannot open the canvas still read it.
4. **Stories.** Every `shared/ui` component and every page has a sibling `*.stories.tsx`
   (CSF3, autodocs). Titles are `UI/<Comp>` and `Screens/<feature>/<Screen>`. Stories are
   tests: smoke renders them all, the coverage guard fails on a missing one. States and
   variants: [stories.md](references/stories.md).
5. **Build.** `pnpm design:build` regenerates `.design-system/` from the stories and the app's
   own styles. It is a build output: never committed, never hand-edited.
6. **Publish.** At closeout, build then publish through the Artifact tool:
   [publish.md](references/publish.md). The DS URL lives in `docs/design/README.md`.
7. **QA.** The QA script lists each `Screens/<feature>` story and the canvas link.

## Constraints

Components that the canvas mounts must stay inside the React 18/19 common API; the bundle and
canvas rules are in [react-rules.md](references/react-rules.md). A product customizes the
Storybook preview and the DS README only through its own seams (`.storybook/preview.product.tsx`,
`docs/design/README.md`), never by editing platform files.
