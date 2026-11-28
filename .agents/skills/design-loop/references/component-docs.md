# Component docs

Every component file that needs a story under `shared/ui` and `widgets/<slice>/ui` has a
sibling plain `.md` (`button.md` beside `button.tsx`). The coverage guard in `pnpm test` fails
naming the file when it is missing. A `.md` never replaces the story.

## Sections

1. **When to use.** The job the component does.
2. **When not to use.** The neighbour that fits better, by name.
3. **Variants and states.** Point at the stories (`UI/<Comp>`); do not restate props.
4. **Content and a11y.** Label rules, keyboard, focus, roles, the copy language.
5. **Do / don't.** Short pairs.

## Rules

- Name tokens (`bg-primary`, `--radius`), never copy their values: the code owns them.
- Props come from the types and autodocs; the `.md` does not list them.
- The first JSDoc line on the component is its one-line summary in the catalog.
- Storybook shows the `.md` above props and stories on the docs page, looked up by the
  story file's path. After changing a component, run `pnpm design:catalog`.

## Brand book

`docs/design/README.md` covers what no component says: concept, logos, color and type by token
name, voice, layout and density, golden rules. Longer topics go in `docs/design/patterns/*.md`.
