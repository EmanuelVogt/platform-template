---
name: template-release
description: Cut a platform-template version: decide the semver, write the changelog section, then `pnpm platform release --push`. Template repository only. Use when asked to release, tag or publish, or when a change products should receive landed on main untagged.
---

# Template Release

A version is one changelog section plus one CI run. Nothing is frozen, nothing is
leased: the run gates the commit it was given and tags **that** commit, so `main` keeps
moving while it runs. The tag and the GitHub Release are cut only by `template-release.yml` —
the `platform-release-guard` hook blocks a hand-made `vX.Y.Z` tag, a tag push and
`gh release create`.

## When a release is due

Every change a product should receive becomes a semver tag. A change reaches the product
when it touches a path **outside** `copier.yml`'s `_exclude` (kernel, `.claude/`,
`.agents/`, `docs/dev/`, root configs, `ci.yml`…). A change confined to `catalog/`,
`docs/platform/`, `scripts/platform/__tests__/`, `template-release.yml` or other excluded paths
ships nothing to products — no version for it alone.

**At most one release a week.** Between releases, changes pile up in the open changelog section.
Out of turn only for a security fix or a defect that stops a product from working — the user says
which. Every version costs each product an update cycle, a major a cycle of its own: hold a
breaking change for a release that already has one, and ship a script in
`scripts/platform/migrations/` for each step a script can do.

## Steps

1. **Start from a clean local `main`** that has every commit to release
   (`git status --short` empty, `git pull` if origin moved).
2. **Pick the version** against the last stable tag (`git tag -l 'v*' --sort=-v:refname | head -1`):
   - **major** `X.0.0` — the product must act by hand (codemod, rename, data move) or a
     platform contract breaks;
   - **minor** `x.Y.0` — new capability, additive, products update with commands only;
   - **patch** `x.y.Z` — fix, nothing new to learn.
3. **Write the section** at the top of `docs/dev/template-changelog.md`, in its own commit
   (`docs(changelog): vX.Y.Z`). It is the only open section — the catalog lint refuses
   two — and the GitHub Release notes are copied from it verbatim:

   ```markdown
   ## vX.Y.Z

   One paragraph: what the product gains, in its terms.

   ### Changes

   1. **Bold one-line claim.** What changed, where (`path`), what it means for the product.

   ### Child migration steps (copier update from v<previous>)

   None — copier update is enough.
   ```

   A non-major's migration steps are either that sentinel, literally, or a numbered list
   whose every step starts with a command in backticks (`` `pnpm install` — why``); prose
   steps are major-only. A catalog entry whose tree changed since the last tag needs its
   `module.json` version bumped first, or the preflight refuses.

4. **Dispatch:** `pnpm platform release --push`. It refuses off `main`, on a dirty tree,
   when the tag already exists or the preflight fails; then pushes `main` (only with
   `--push`) and runs `gh workflow run template-release.yml -f sha=<HEAD>`. No argument: the
   version is always the changelog's top section.
5. **Watch:** `gh run list --workflow=template-release.yml --limit 1`, then `gh run watch <id>`
   (or a `shell-runner`). Green ends with the tag and the Release on origin —
   `git ls-remote --tags origin vX.Y.Z` is the proof.
6. **Report** to the user: version, tagged commit, run URL and its job count, the Release
   URL.

## When the run is red

- **Flake / infrastructure** → `gh run rerun --failed <id>`: same commit, same version.
- **Real failure** → fix on `main` as a normal commit (no changelog edit needed unless the
  fix changes what the section says), then `pnpm platform release --push` again: the tag
  does not exist yet, so the same version is dispatched for the new HEAD. Nothing to
  abort, nothing to clean.
- **Two dispatches at once** → the `release` concurrency group queues the second; when it
  runs, the preflight finds the tag the first one cut and fails fast. Harmless.

## Caveats

- Running the workflow from the Actions tab with an empty `sha` releases `main`'s head —
  the same gate and the same preflight apply.
- Catalog entry tags (`catalog/<name>[-<variant>]@x.y.z`, AD-040) need no manual step: the
  `tag` job of `template-release.yml` cuts every missing one on the release commit, right after
  `vX.Y.Z` (`scripts/platform/cut-entry-tags.mjs`); a re-run skips those that exist.
- A product never runs this: `pnpm platform release` refuses without `catalog/`.
