# Catalog entry authoring

Entry authoring lives here, not in `docs/catalog/catalog.md` — that file ships to every child and
covers only what a child consumes (`pnpm platform module add`, `dependsOn`, the entry model). See
it first; this file covers the rest, for whoever works inside this repository.

## Authoring an entry

1. Code in `api/**` mirrors the structure of `apps/api/src/modules/<name>/**`, including its
   own tests (`*.spec.ts`, `*.int-spec.ts`, `*.e2e-spec.ts`).
2. The web part, if any, is `web/core` (pure TS) and `web/react` (react-query hooks/options) —
   see the raw-web rule in `docs/catalog/catalog.md`.
3. Manual migrations (triggers, functions — never table creation) live in
   `migrations/custom/NN_<slug>.sql`; the child app generates the real migrations with
   `drizzle-kit generate` at `module add` time, so the numbering, `when` and the snapshot
   chain belong to the child.
4. `README.md` follows the fixed section contract described in
   [`README-contract.md`](./README-contract.md).
5. `CHANGELOG.md` follows keep-a-changelog and cites the advisories carried by each version.
6. Parity tests in `parity/*.parity.spec.ts` compare the entry's behavior against
   `parity/contract.snapshot.json`.

## Lint and checks

- **`pnpm catalog:lint`** runs on the lefthook pre-commit hook for `catalog/**`,
  `docs/advisories/**` and `docs/dev/template-changelog.md`. It validates `module.json`
  against the schema, the README sections per `README-contract.md`, the `web/**` import
  allow-list, a `CHANGELOG.md` title matching `module.json.version`, and the advisories'
  frontmatter (`module` is `kernel` or any entry name under `catalog/`, as `<name>` or
  `<name>/<variant>`).
- **Entry tags** `catalog/<name>[-<variant>]@x.y.z` are cut by `template-release.yml`
  (`cut-entry-tags.mjs`) at the kernel tag's commit; never by hand. The `-<variant>` segment
  is present iff `module.json` declares `variant`.
  - An entry that changed must bump `module.json.version` (`lintEntryBump`, measured against
    the entry's own tag).
  - Every entry version the latest kernel tag ships must have a reachable tag
    (`lintEntryTagCoverage`).
  - `module add` looks the tag up on the template origin and records it as `entryTag` in
    `.platform-modules.lock`; it fails on a missing tag when the catalog came from a released
    kernel tag, unless `--allow-untagged`. Branch or local catalogs install with a warning.
  - Shared tag helpers live in `scripts/platform/lib/entry-tags.mjs`, never in `lint.mjs`
    (excluded from the copier; `excluded-imports.test.mjs`).
- **Advisory-required rule** (`scripts/platform/advisory-required.mjs`): a change under
  `catalog/<entry>/(api|web|migrations|parity)/**` needs a `docs/advisories/ADV-*.md` with
  `module: <entry>` in the same commit, or the trailer `Advisory: none — <reason>` on that
  commit; otherwise it fails. Runs in the lefthook commit-msg hook and in the `gates` job of
  `.github/workflows/template-ci.yml`, which judges each commit by its own message. `module: kernel`
  advisories are never demanded by it. The advisory's shape is in
  [`docs/advisories/README.md`](../advisories/README.md).
- **`pnpm catalog:check [entry…]`** (`scripts/platform/catalog-check.mjs`) is not a git hook
  (it takes minutes): it renders a kernel-only child via copier into a scratch directory, runs
  `pnpm install`, and for each entry in topological order does a cumulative `module add` +
  scoped tests; at the end it runs `pnpm check && pnpm test` plus parity. It is the **pre-tag
  gate**, triggered manually or in CI before the release that cuts the entry tags.
