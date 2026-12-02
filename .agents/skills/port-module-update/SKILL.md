---
name: port-module-update
description: Port a newer catalog version of an already-installed module into a child repo, file by file, without clobbering local edits. Use when a module installed from the platform catalog has a newer version available, or when `pnpm platform module update <name>` tells you to use this skill instead (it is a deliberate stub — see below).
---

# Port Module Update

## Input

`<module>` — the installed module's catalog name, including variant if it has one (e.g. `identity/single-tenant`).

## Why this is a skill, not a CLI command

`pnpm platform module update <name>` is a deliberate stub (`scripts/platform/cli.mjs`, `updateCommand`): it prints a pointer to this skill and exits 0. It does no diffing. Porting a version bump requires judgment a script can't safely automate — whether a locally-edited file can be overwritten, which migrations must run, whether parity still holds — so it is agent/human work by design.

## Steps

1. **Read the child's lock.** `.platform-modules.lock` at the child repo's root, key `modules.<module>`. Pull `version`, `catalogRef`, `files: [{ path, sha256 }]` (`path` is relative to the child root), `migrations: []`. (This is the shape `scripts/platform/lib/apply.mjs`'s `writeLock` actually produces — per-module `catalogRef`, no repo-wide `catalog.source/ref` block exists in the lock today.)
2. **Resolve the catalog ref.** The catalog source is the one in the lock's `catalogRef` (`<source>#<ref>`); clone it into a throwaway directory and check out the tag `catalog/<name>[-<variant>]@<version>`, where `<version>` is the lock's recorded `version`. No such tag → stop, report `no-catalog-tag`.
3. **Diff the entry.** In that clone, diff the installed-version tag against the target tag (latest `catalog/<name>[-<variant>]@*` tag, or the tag of the template release being ported) restricted to `catalog/<name>/{api,web,migrations/custom,parity}`; `module.json`/`README.md` changes alone don't need porting.
4. **Read the CHANGELOG range.** `catalog/<name>/CHANGELOG.md`, every version heading strictly between the lock's `version` and the target tag's `module.json.version`. A version with committed code but no heading → stop, report `changelog-gap`.
5. **Per changed file, hash-gate it.** Map catalog path to installed path (`api/**` → `apps/api/src/modules/<name>/**`; `web/core|react` → `<webRoot>/core|react`; `parity/*.parity.spec.ts` and `parity/contract.snapshot.json` → `apps/api/src/modules/<name>/__parity__/`). Hash the child's current file and compare to the lock's `files[].sha256` for that path:
   - Unchanged since install → apply the catalog version.
   - Changed → do not overwrite; stop for *that file*, add it to a manual-merge list, and keep going with the rest of the diff.
6. **Migrations.** If any changed/ported file touches a Drizzle table definition, run `drizzle-kit generate` for the child's api app.
7. **Parity.** Run the entry's parity spec (`apps/api/src/modules/<name>/__parity__/*.parity.spec.ts`) so a drift the diff missed still fails loudly.
8. **Bump the lock.** Update `modules.<name>.version`, `.catalogRef`, refresh `files[].sha256` for every applied file, append any new migration filenames to `migrations[]`.
9. **Ledger.** Append every advisory id listed by the CHANGELOG headings in the ported range to the child's `docs/advisories/APPLIED.md`.
