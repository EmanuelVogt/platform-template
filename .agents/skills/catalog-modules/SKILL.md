---
name: catalog-modules
description: Consume the module catalog from a child repo with `pnpm platform module add|adopt|list` and the advisory ledger. Use when installing, adopting or listing a catalog module, or deciding between add, adopt and port.
---

# Catalog Modules

## The catalog

Entries at `catalog/<name>[/<variant>]/` in this template repo (`ls catalog/`). Each has `module.json` (`name`, `version`, `dependsOn`, `apiModule`, `env`, `web`, `customMigrations` — schema at `catalog/schema/module.schema.json`, `additionalProperties: false`; there is **no `files` property** — installed files are discovered by directory convention, never listed in `module.json`), `README.md`, `CHANGELOG.md`, `api/`, optionally `web/`, `migrations/custom/`, `parity/`.

Install convention: `api/**` → `apps/api/src/modules/<name>/**`; `web/core|react` → `<webRoot>/core|react`; `parity/*.parity.spec.ts` and `parity/contract.snapshot.json` → `apps/api/src/modules/<name>/__parity__/`.

Dependency graph: acyclic, from each `module.json` `dependsOn`. `resolveDeps` (`scripts/platform/lib/plan.mjs`) computes this order from the child's lock and the target's manifest, and rejects a cycle with exit code 5 (`EXIT_CODES.MISSING_DEPS`, shared with the "missing dependency" case).

## Commands

- `pnpm platform module add <name>` — fresh install: resolves the catalog entry and its deps, copies `api/`/`web/`/`parity/` into the child, writes `.platform-modules.lock` (with per-file sha256), regenerates the module registry, generates migrations, regenerates the contract, and runs the api/web tests. Options: `--variant`, `--catalog-ref`, `--with-deps`, `--no-web-react`, `--web-root`, `--force`, `--dry-run`, `--skip-tests`, `--rollback`.
- `pnpm platform module adopt <name>` — for a module already vendored by hand (files copied outside the CLI): writes the lock entry only (files list + sha256, `migrations: []`) so tooling knows about it. Does **not** copy files, run migrations, regenerate the registry, or run tests.
- `pnpm platform module list` — prints each installed module as `<name>[/<variant>]: lock=<lock version> catalog=<current catalog version>`, so a stale install is visible at a glance.
- `pnpm platform module update <name>` — takes an installed entry to the catalog version: replaces what the product never touched, three-way merges what it edited, applies only the new migrations, then contract, tests and lock. Stops with exit 16 on files it cannot decide; `--continue` resumes. Options: `--dry-run`, `--catalog-ref`, `--base-ref`, `--web-root`, `--skip-tests`.
- `pnpm platform advisory detect <id>` — runs the advisory's declared detection command against the child repo and reports affected/not affected.

## When to use which

- Never installed before → `module add`.
- Files already sitting in the tree from a manual copy, just need the lock to catch up → `module adopt`.
- Already installed and the catalog has a newer version → `module update`; the `port-module-update` skill covers the conflicts.
- Just checking what's installed and whether it's behind → `module list`.

## Advisories

Downstream (child repo): the ledger is `docs/advisories/APPLIED.md`, one line per applied advisory in the form `- ADV-YYYYMMDD-NN ...` (the format `readLedger` in `scripts/platform/lib/advisories.mjs` parses).

Upstream (authoring a catalog entry in this template repo): the repo's own `commit-msg` hook rejects a commit that stages `catalog/<entry>/(api|web|migrations|parity)/**` without also staging a corresponding advisory — the authoring-side counterpart of the same ledger discipline children keep on the other end.

## Two standing decisions worth knowing before touching an entry

- Port inversion (breaking a real dependency edge by inverting who calls whom) is only justified where an actual cycle exists; every other cross-entry relationship is a plain declared `dependsOn`.
- A cross-entry end-to-end test lives in the entry that is _downstream_ in the dependency graph (the dependent), never in the dependency it reaches into.
