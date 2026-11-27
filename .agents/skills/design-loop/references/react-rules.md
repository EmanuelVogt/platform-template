# React rules for DS components

The DS bundle is one IIFE. It reads react, react-dom and the JSX runtime from `window` globals;
the app's own React 19 ships as IIFE files in `components/lib/` and runs the DS previews. The
Design canvas ignores those files and mounts components on its own React 18.3.1.

## Consequence for `shared/ui`

A component the canvas mounts stays in the API React 18 and 19 share:

- no `use`, `useActionState`, `useOptimistic`, `useFormStatus`, `useEffectEvent`, `Activity`,
  or `<Context value>` as a provider (the builder warns naming the import);
- `ref` as a prop does not forward on 18: wrap in `forwardRef` when a ref must reach the DOM
  (Radix `asChild`, popover anchors);
- no `next/*` imports in `shared/ui` (the build fails naming the cause);
- no CJS `require` of react and no other react subpath import.

## Build behaviour worth knowing

- The entry is every `shared/ui/**/*.tsx`, never an index barrel (Golden Rule 3). Two files
  exporting the same name fail the build.
- The namespace matches `^[A-Z][A-Za-z0-9]*$` and is not `React` or `ReactDOM`.
- `bundle.css` carries the app's theme CSS and utility CSS. Its global reset leaks into
  artboard markup, so artboards set type inline.
- Files exist but nothing bundled: exit non-zero. No component files: tokens, README, cover and
  index still build, with no bundle.
