# Platform template — origin, boundary and updates

This repository was born from `platform-template` via [copier](https://copier.readthedocs.io).
The `.copier-answers.yml` file at the root stores the answers and the template version
(`_commit`) — it is what allows receiving platform updates without a shared git
history. Never edit that file by hand.

## What is kernel, what is catalog, what is product

| Layer                                                                                                          | Owner                                                                                 | Where                                                                                                     |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| API kernel (transaction, outbox, actor ALS, tracing, idempotency, listing, health, limiter, access guard)      | platform                                                                              | `apps/api/src/shared/**`                                                                                  |
| API boot entrypoint                                                                                            | platform                                                                              | `apps/api/src/main.ts`                                                                                    |
| Product boot seam (runs after `mountDocs`, before `listen`)                                                    | product (ships as a no-op; `_skip_if_exists`)                                         | `apps/api/src/bootstrap.product.ts`                                                                       |
| Module catalog (versioned entries, outside copier)                                                             | platform                                                                              | `catalog/<entry>[/<variant>]/`                                                                            |
| Composition root                                                                                               | **product** (receives the installed entries)                                          | `apps/api/src/app.module.ts`, `apps/api/src/platform-modules.ts` (generated), `apps/api/src/db/schema.ts` |
| Installed catalog entry                                                                                        | product (copied; owner from `module add` on)                                          | `apps/api/src/modules/<entry>`                                                                            |
| Business modules                                                                                               | product                                                                               | `apps/api/src/modules/<your-module>`                                                                      |
| Kernel migrations                                                                                              | platform                                                                              | `apps/api/drizzle/migrations/*_kernel_*`                                                                  |
| Entry migrations                                                                                               | generated in the product by `module add`                                              | `apps/api/drizzle/migrations` (generated)                                                                 |
| Business migrations                                                                                            | product                                                                               | `apps/api/drizzle/migrations` from `1000_` on                                                             |
| HTTP contract and generated client                                                                             | platform (mechanism) / product (routes)                                               | `openapi.json`, `packages/api-client`                                                                     |
| Headless front end (transport, CSRF, access guard, unstyled layout)                                            | platform                                                                              | `apps/web/src/app/**`, `shared/{config,store,lib,test}`                                                   |
| Web auth-guard registration seam                                                                               | platform (mechanism) / product (guard, registered without editing the file)           | `apps/web/src/app/router/shell.tsx`                                                                       |
| Web layout and home seams (`registerAppLayout`, `registerHomePage`)                                            | platform (mechanism) / product (layout and home, registered without editing the file) | `apps/web/src/app/router/shell.tsx`                                                                       |
| Web provider seam                                                                                              | platform (mechanism) / product (providers, registered without editing the file)       | `apps/web/src/app/providers/app-providers.tsx`                                                            |
| Web protected-routes registry                                                                                  | platform (mechanism) / product (routes, registered without editing the file)          | `apps/web/src/shared/config/routes.ts`                                                                    |
| Web part of an installed entry                                                                                 | product (copied)                                                                      | `apps/web/src/entities/<entry>/{core,react}`                                                              |
| Storybook preview seam (decorators, parameters, docs theme)                                                    | product (ships as a no-op; `_skip_if_exists`)                                         | `apps/web/.storybook/preview.product.tsx`                                                                 |
| Storybook manager seam (manager theme)                                                                         | product (ships as a no-op; `_skip_if_exists`)                                         | `apps/web/.storybook/manager.product.ts`                                                                  |
| Design System brand book (README, patterns)                                                                    | product (`_skip_if_exists`)                                                           | `docs/design/README.md`                                                                                   |
| Product routes and screens, UI kit                                                                             | product                                                                               | `apps/web/src/app/router/product-routes.tsx` and everything it imports                                    |
| Headless front end (Next)                                                                                      | platform                                                                              | `apps/web/app/**`, `src/_app/{config,providers,product/seams,layout/root-layout}`, `src/shared/**`        |
| Product layout slot (Next)                                                                                     | product                                                                               | `src/_app/layout/product-shell.tsx`                                                                       |
| Product seams registration (Next)                                                                              | product (ships as a no-op; `_skip_if_exists`)                                         | `src/_app/product/register.ts`                                                                            |
| Product routes (Next)                                                                                          | product                                                                               | `app/<route>/page.tsx` + `src/_pages/<route>`                                                             |
| Product hooks (any event; the dispatcher `product-hooks.mjs` is registered in `settings.json` for every event) | product (ships empty)                                                                 | `.claude/product-hooks/<Event>/*.mjs`                                                                     |
| Agent harness (hooks, agents, skills, `AGENTS.md`), handbooks, CI, Docker, deploy                              | platform                                                                              | `.claude/`, `.agents/`, `docs/`, `.github/`, `apps/*/Dockerfile`                                          |
| Decision log, specs, README                                                                                    | product                                                                               | `.ca-plans/`, `.specs/`, `README.md`                                                                      |
| Layer                                                                                                          | Owner                                                                                 | Where                                                                                                     |
| ---------------------------------------------------------------------------------------------------------      | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| API kernel (transaction, outbox, actor ALS, tracing, idempotency, listing, health, limiter, access guard)      | platform                                                                              | `apps/api/src/shared/**`                                                                                  |
| API boot entrypoint                                                                                            | platform                                                                              | `apps/api/src/main.ts`                                                                                    |
| Product boot seam (runs after `mountDocs`, before `listen`)                                                    | product (ships as a no-op; `_skip_if_exists`)                                         | `apps/api/src/bootstrap.product.ts`                                                                       |
| API contract export and conformance specs                                                                      | platform                                                                              | `apps/api/src/openapi/**`, `apps/api/src/modules/module-boundaries.spec.ts`, `apps/api/vitest.*.mts`      |
| Hygiene baseline overlay (records of product specs and installed entries)                                      | product (ships as `{}`; `_skip_if_exists`)                                            | `apps/api/src/shared/test/hygiene/harness-hygiene-baseline.product.json`                                  |
| Module catalog (versioned entries, outside copier)                                                             | platform                                                                              | `catalog/<entry>[/<variant>]/`                                                                            |
| Composition root                                                                                               | **product** (receives the installed entries)                                          | `apps/api/src/app.module.ts`, `apps/api/src/platform-modules.ts` (generated), `apps/api/src/db/schema.ts` |
| Installed catalog entry                                                                                        | product (copied; owner from `module add` on)                                          | `apps/api/src/modules/<entry>`                                                                            |
| Business modules                                                                                               | product                                                                               | `apps/api/src/modules/<your-module>`                                                                      |
| Kernel migrations                                                                                              | platform                                                                              | `apps/api/drizzle/migrations/*_kernel_*`                                                                  |
| Entry migrations                                                                                               | generated in the product by `module add`                                              | `apps/api/drizzle/migrations` (generated)                                                                 |
| Business migrations                                                                                            | product                                                                               | `apps/api/drizzle/migrations` from `1000_` on                                                             |
| HTTP contract and generated client                                                                             | platform (mechanism) / product (routes)                                               | `openapi.json`, `packages/api-client`                                                                     |
| Headless front end (transport, CSRF, access guard, unstyled layout)                                            | platform                                                                              | `apps/web/src/app/**`, `shared/{config,store,lib,test}`                                                   |
| Web auth-guard registration seam                                                                               | platform (mechanism) / product (guard, registered without editing the file)           | `apps/web/src/app/router/shell.tsx`                                                                       |
| Web layout and home seams (`registerAppLayout`, `registerHomePage`)                                            | platform (mechanism) / product (layout and home, registered without editing the file) | `apps/web/src/app/router/shell.tsx`                                                                       |
| Web provider seam                                                                                              | platform (mechanism) / product (providers, registered without editing the file)       | `apps/web/src/app/providers/app-providers.tsx`                                                            |
| Web protected-routes registry                                                                                  | platform (mechanism) / product (routes, registered without editing the file)          | `apps/web/src/shared/config/routes.ts`                                                                    |
| Web part of an installed entry                                                                                 | product (copied)                                                                      | `apps/web/src/entities/<entry>/{core,react}`                                                              |
| Storybook preview seam (decorators, parameters, docs theme)                                                    | product (ships as a no-op; `_skip_if_exists`)                                         | `apps/web/.storybook/preview.product.tsx`                                                                 |
| Storybook manager seam (manager theme)                                                                         | product (ships as a no-op; `_skip_if_exists`)                                         | `apps/web/.storybook/manager.product.ts`                                                                  |
| Design System brand book (README, patterns)                                                                    | product (`_skip_if_exists`)                                                           | `docs/design/README.md`                                                                                   |
| Product routes and screens, UI kit                                                                             | product                                                                               | `apps/web/src/app/router/product-routes.tsx` and everything it imports                                    |
| Headless front end (Next)                                                                                      | platform                                                                              | `apps/web/app/**`, `src/_app/{config,providers,product/seams,layout/root-layout}`, `src/shared/**`        |
| Product layout slot (Next)                                                                                     | product                                                                               | `src/_app/layout/product-shell.tsx`                                                                       |
| Product seams registration (Next)                                                                              | product (ships as a no-op; `_skip_if_exists`)                                         | `src/_app/product/register.ts`                                                                            |
| Product routes (Next)                                                                                          | product                                                                               | `app/<route>/page.tsx` + `src/_pages/<route>`                                                             |
| Agent harness (hooks, agents, skills, `AGENTS.md`), handbooks, CI, Docker, deploy                              | platform                                                                              | `.claude/`, `.agents/`, `docs/`, `.github/`, `apps/*/Dockerfile`                                          |
| Decision log, specs, README                                                                                    | product                                                                               | `.ca-plans/`, `.specs/`, `README.md`                                                                      |

The rule that keeps `copier update` conflict-free: **the product adds files; it does not
edit platform files**. Where the platform needs to be extended, it exposes a catalog entry
(`pnpm platform module add`) or a kernel port (an interface declared next to the concept, in
`shared/kernel/`) — never an edit point. If you catch yourself editing a kernel file, the
change probably belongs in the template (open a PR there) or a port is missing.

## Receiving a platform update

```
uv tool install copier        # or pipx install copier — once per machine
git status                    # a clean working tree is mandatory
copier update                 # applies the diff template@_commit → template@latest with a 3-way merge
```

Conflicts show up as regular `<<<<<<<` markers; resolve them, run `pnpm check` and the
tests, and commit. To jump to a specific version: `copier update --vcs-ref vX.Y.Z`.
To see what would change without touching the disk: `copier update --pretend --diff`.

### The agent routine

The `template-update` skill owns it (one cycle per major, one for the non-majors between two majors; `pnpm platform status` for the state).
The conflict rule is the ownership table above: platform path → template side; generated
files and lockfiles → regenerate. Push, tag and deploy stay the user's acts.

### Dropping a platform file on purpose

A platform-owned file the product deleted comes back with the next `copier update` that adds
or touches it (`_skip_if_exists` only protects files that still exist). To keep it gone, list
its path — one per line, `#` comments allowed, a directory removes the whole tree — in
`.platform-deleted` at the product root. `scripts/platform/apply-deleted.mjs`, run by
copier's `_tasks` after every render, removes the listed paths again; the file itself is
yours and the template never ships or overwrites it. Paths outside the root, `.git` and the
list file are ignored. The `template-update` routine re-checks the list after each tag.

### Your own Claude Code hooks

`.claude/settings.json` and `.claude/hooks/` are platform-owned: a hook of yours added there
is overwritten or conflicts on the next update, and a same-named file replaces yours. Put the
product's hooks in `.claude/product-hooks/<Event>/*.mjs` (`PreToolUse`, `PostToolUse`,
`SessionStart`, `Stop`, ...). `settings.json` registers the `product-hooks.mjs` dispatcher
once per event; it runs your scripts in name order with the same stdin payload (there is no
matcher — read `tool_name` and exit 0 when it is not yours), and the first one that exits 2
blocks. The platform's own hooks that only make sense in the template repository carry a
`platform-` prefix (`platform-release-guard`), so a product hook never collides with one.

## Module catalog

Platform modules are no longer copied by copier — they live as versioned entries in
`catalog/<entry>[/<variant>]/`, excluded from the rendered template. The structure of an
entry, README, versioning and the raw-web rule are in
[`docs/catalog/catalog.md`](../catalog/catalog.md); here is only what the product uses
day to day.

### Commands

`pnpm platform --help` lists every command.

`module add` also deletes the template-only files (`TEMPLATE_ONLY_FILES` in `apply.mjs`) — guards
that only hold while no entry is installed, such as `template-kernel-only.spec.ts` (KRN-01) and the
OpenAPI contract (`apps/api/test/openapi-contract.e2e-spec.ts` + snapshot) and the
undeclared-route 403 e2e (`apps/api/test/access-guard.e2e-spec.ts`).

### `.platform-modules.lock`

Generated by `module add`/`module adopt`, at the product root — never edited by hand:
catalog source (`catalog.source`/`ref`) and, per entry, variant, version, install date,
copied files (with hash) and generated migrations. `apps/api/src/platform-modules.ts` and
`apps/api/src/db/platform-schema.ts` are generated from it — also never edited by hand
(the header of each one says so).

### Advisories

Format, ledger (`docs/advisories/APPLIED.md`) and detection: [`docs/advisories/README.md`](../advisories/README.md).

### Porting an entry update

`pnpm platform module update <name>` compares the installed version, the catalog's and the file in the
product: it replaces what the product never touched, three-way merges what it edited and stops, with
the lock unchanged, on what it cannot decide (`--continue` resumes). `--dry-run` shows the plan. The
`port-module-update` skill covers the decisions.

### Recipe: `/docs` protected by login

The template mounts `GET /docs` without authentication and without depending on any
module. A product that needs the login back:

1. Installs the entry that brings authentication (`pnpm platform module add <entry-with-auth>`).
2. Replaces the current `/docs` mount with a version that applies the entry's
   authentication guard/middleware before serving the documentation — reuse the session
   mechanism that already exists in the entry, do not invent a new one.
3. Covers the behavior with a product-owned e2e test — the template no longer ships an
   authenticated `/docs` test.

## Migrations

- Kernel: `NNNN_kernel_<slug>` in `apps/api/drizzle/migrations`. One that arrives after the product has
  migrations of its own collides with them in the journal and the snapshots: never merge those by hand —
  `pnpm platform template migrate` regenerates it at the end of the product's chain.
- Catalog entries never bring numbered table SQL: tables come as TS
  (`infrastructure/tables/**`) and manual steps (trigger, function) in
  `migrations/custom/NN_<slug>.sql`; the product generates the real migration on
  `module add` (`drizzle-kit generate` + `--custom` per manual file) — numbering,
  `when` and the snapshot chain belong to the product.
- The product's business migrations keep the `1000_` prefix. Generate them with
  `pnpm --filter api db:generate:product <name>` (not bare `db:generate`, which names the file
  by journal index, e.g. `0005_x.sql`): it runs `drizzle-kit generate`, then renames the new
  `.sql` and its journal `tag` to the next free `1000+` number, leaving `idx`, `when` and the
  snapshots as drizzle-kit wrote them. `pnpm --filter api db:check:journal` enforces the range on every migration not yet on origin's default branch (history already there is never renamed):
  every tag must be a kernel tag (`NNNN_kernel_<slug>`), a catalog-entry migration recorded in
  `.platform-modules.lock` (`modules.<entry>.migrations`), or a product tag numbered `>= 1000`.
- Single journal (`apps/api/drizzle/migrations/meta/_journal.json`) — after a
  `copier update` that brings new kernel `0000`/`0001`, if
  `pnpm --filter api db:check:journal` fails because a platform entry "was born in the
  past" of the product's journal, re-stamp the `when` of the received entries to a value
  greater than that of the last migration already applied in the product, preserving the
  order among them.

## Giving an improvement back to the platform

A generic fix (kernel, harness, docs, infra) is born here? Reproduce it in the template
repository as a PR, publish a tag, and bring it back with `copier update`. Do not keep the
fix only locally: on the next update it becomes a conflict.

To _report_ a platform defect or improvement upstream instead of fixing it yourself, the
flow is the `platform-feedback` skill, run by the agent on its own the moment it confirms
the finding: draft `.platform-feedback/<slug>.md` (platform-owned paths only — the
product's business code never leaves the repo), then
`pnpm platform feedback <draft> --submit` validates the scope, scans for secrets and for
the product's identity (the upstream is public), stamps the installed template/module
versions and only then files the issue. A blocked draft sends nothing. A successful submit
deletes the draft and its generated `<slug>.issue.md` and prints the issue URL — the issue is
the only record left; any failure keeps both files for the next attempt.
