---
name: template-update
description: Bring a child product up to date with platform-template: copier update one cycle at a time, migration steps, stale catalog entries and advisories. Use when the session hook or `pnpm platform status` says it is behind, or when asked to update/sync the template.
---

# Template Update

## Input

Optional `<target>` — a template tag (`v2.1.0`). Default: every stable tag after the
installed one, applied in order.

## What this routine covers (and the three layers it crosses)

A product receives platform changes through three channels, each with its own tool; this
skill runs them in order and stops at the same place every time:

| Layer                                  | Tool                                      | Unit         |
| -------------------------------------- | ----------------------------------------- | ------------ |
| Kernel, harness, handbooks, CI, Docker | `copier update --vcs-ref <tag>`           | one cycle    |
| Installed catalog entries              | `pnpm platform module update <entry>`     | one entry    |
| Retroactive fixes on entries           | `docs/advisories/ADV-*.md` + `APPLIED.md` | one advisory |

Push, release and deploy are the user's acts (`.agents/skills/dev-workflow/SKILL.md`); this routine
ends at a local branch that passes the gates.

## Who runs it

The main window does not run this routine inline — it dispatches the
`template-updater` agent (`.claude/agents/template-updater.md`), which reads this skill
and executes Preconditions and Steps 1–5 in its own discarded context:

```
Agent(subagent_type: "template-updater", model: "sonnet", prompt: "update the template[ to <target>]")
```

- **Verdict `DONE`** → the caller merges the update branch into the local default branch and closes the
  worktree (`.agents/skills/dev-workflow/SKILL.md`), then writes the report in the product locale (see
  [Report](#report)) from the agent's return. The author of the update never merges it.
- **`UP-TO-DATE` / `NOT-A-CHILD`** → one line to the user, nothing else.
- **`BLOCKED`** → relay the blocker; a cycle that failed at sonnet is re-dispatched once at
  `opus` with `escalation: <the blocker>` in the description, resuming the same worktree.
- Sonnet for every first dispatch; opus up front only for a major bump whose
  `--pretend --diff` shows kernel conflicts.

Run inline only when the harness has no `Agent` tool (Cursor, Codex): then this window
follows the steps below itself.

## Preconditions

1. `.copier-answers.yml` exists at the root (otherwise this is not a generated product —
   stop) **and carries the answers** (`project_name`, `project_slug`, `github_org`,
   `github_repo`, `root_domain`, `app_domain`) plus a `_commit` that is the tag the
   product was really generated from. A product born before template v2.2.0 has only
   `_src_path` and `_commit: v1.0.0` (a test fixture leaked over the rendered file):
   repair it once, by hand, before anything else — the answers from `AGENTS.md`/
   `package.json`/`README.md`, `_commit` from `docs/dev/template-changelog.md`'s top
   entry in the product — commit it, and only then continue. Apart from that repair
   and the post-cycle assertion in step 2.3, never edit it by hand; copier owns `_commit`.
2. `copier --version` ≥ 9.4 — install once per machine with `uv tool install copier` (or
   `pipx install copier`).
3. `git status --short` is clean and HEAD is the local default branch (`develop`). An untracked file you did not
   create is another session in flight — do not clean it, stop and say so.
4. `pnpm platform status` — read `installed`, `latest` and the ordered list of tags
   behind. `--json` gives the same as data. Nothing behind → report "up to date" and stop.

## Steps

1. **Worktree.** A template update crosses apps, can bring migrations and touches the
   harness: it is never a small task. Branch from the local default branch, inside a worktree:
   `git worktree add .worktrees/template-update-<target> -b chore/template-update-<target> <default-branch>`.
   Everything below runs inside that worktree.
2. **One cycle at a time**, in the order `pnpm platform status` prints (`update cycles:`): a major
   goes alone; the minors and patches between two majors are one jump to the last of them. For each
   cycle, `<tag>` being its last tag:
   1. `copier update --trust --vcs-ref <tag>` (add `--pretend --diff` first when the tag
      is a major bump, to read the blast radius before touching the disk).
   2. **Resolve conflicts** — inline `<<<<<<<` markers and `*.rej` files. The rules are in
      the next section; a `.rej` is applied by hand and deleted, never committed.
   3. **Assert `_commit`.** After the update, `_commit` in `.copier-answers.yml` must equal
      the `--vcs-ref` you asked for. If it names another tag that points at the same commit
      (`git rev-parse <recorded>^{commit}` equals `git rev-parse <requested>^{commit}`, e.g. a
      `catalog/<entry>@x.y.z` tag), rewrite it to the requested tag and say so in the report.
      That is the only sanctioned hand edit of `_commit`; any other mismatch is `BLOCKED`.
   4. **Read the child migration steps** — `docs/dev/template-changelog.md` just arrived
      updated; run the `### Child migration steps` of every version
      the cycle covers, ascending, verbatim (codemods,
      dependency removals, `pnpm install`, journal re-stamp). A version without that
      section has no manual step.
      A platform file the product deleted on purpose and that came back is not a conflict:
      list it in `.platform-deleted` (`docs/dev/template.md` § Dropping a platform file on
      purpose); the post-render task removes it on the next update, `node
scripts/platform/apply-deleted.mjs` does it now.
   5. `pnpm install`, then `pnpm skills:sync` (the skills are symlinks relinked by copier's
      post-task; re-run it if `.claude/skills` shows broken links).
   6. **Gate** — `pnpm check`, `pnpm test`, `pnpm --filter api db:check:journal`. A red
      gate is fixed inside the cycle, never carried to the next one. A jump whose conflict or red gate
      cannot be traced to one version: drop the cycle's uncommitted work in this worktree and redo it
      one tag at a time.
   7. **Commit** — `chore(template): update to <tag>`, the contract regen (if
      `pnpm contract` changed `openapi.json` or `packages/api-client`) in its own commit.
3. **Catalog entries.** `pnpm platform status` prints an `entries:` line naming each installed
   entry behind the catalog at your kernel tag (`pnpm platform module list` shows `lock=` vs
   `catalog=`) — `pnpm platform module update <entry>`
   for each one, dependencies first (`port-module-update` skill when it stops), one entry per commit
   (`chore(catalog): port <entry> to <version>`).
4. **Advisories.** The pending list is in the session-start context or in
   `pnpm platform status`; for each: `pnpm platform advisory detect <id>`, apply the `fix`
   declared in the advisory's frontmatter when affected, append the ledger line to
   `docs/advisories/APPLIED.md` (`- ADV-YYYYMMDD-NN — YYYY-MM-DD — <commit>`). One commit
   per advisory.
5. **Final gate** — only when step 3 or 4 committed something after the last cycle's green gate:
   `pnpm check` and `pnpm test` on the whole branch; the pre-push gate is in `dev-workflow` § Gates.
6. **Report** — the agent returns the compact report in its card's format and stops at
   the green branch; the caller writes the report in the product locale (see below), merges locally into
   the default branch and closes the worktree per `.agents/skills/dev-workflow/SKILL.md`; the push is the user's.

## Conflict rules

The table in `docs/dev/template.md` § "What is kernel, what is catalog, what is product"
decides every conflict; the rule behind it is **the product adds files; it does not edit
platform files**.

- **Platform-owned path** (kernel `shared/**`, `.claude/`, `.agents/`, `docs/` handbooks,
  `.github/`, Dockerfiles, root configs) → take the template side. If the product had
  edited that file, the edit is a smell: port what the product needed to a kernel port or
  to a PR upstream, and say so in the report. Do not keep a local fork of a platform file.
- **Product-owned path** (business modules, `product-routes.tsx`, UI kit, `.ca-plans/`, a
  pre-migration spec directory the product still carries, `README.md`, `APPLIED.md`,
  `.platform-modules.lock`) → copier does not touch these (`_skip_if_exists`); a conflict
  there means the product put code in a platform file — move it.
- **Composition root** (`app.module.ts`, `db/schema.ts`, `platform-modules.ts`) → product
  side; `platform-modules.ts` and `platform-schema.ts` are regenerated, never merged.
- **`package.json`** → keep both: the template's scripts/devDependencies and the product's
  additions. Copier's post-task prunes the `catalog:*` scripts again.
- **Lockfiles and generated files** (`pnpm-lock.yaml`, `openapi.json`,
  `packages/api-client/src/generated/**`) → never merge by hand; take either side and
  regenerate (`pnpm install`, `pnpm contract`).
- **Migrations** → a new `NNNN_kernel_*` that conflicts in `_journal.json` or a snapshot is left as it is and
  settled by `pnpm platform template migrate --target <tag>`, never by hand; a kernel `0000_`/`0001_` that "was born in the past" of the product's
  journal is re-stamped (`docs/dev/template.md` § Migrations); product migrations keep
  `1000_` (`pnpm --filter api db:generate:product <name>`).
- **`AGENTS.md`/`CLAUDE.md`** → template side; `CLAUDE.md` stays the symlink.

## Report

What the user reads, in the product locale: installed → target, one line per cycle applied, the
conflicts and the side taken on each (platform-file edits found in the product are the
headline), entries ported, advisories applied, the gate results with numbers, and what is
left for them — the push, any platform-file edit that needs an upstream PR. A `.rej`
resolved by hand is named file by file.

## Caveats that bite

- `copier update` refuses a dirty tree, including untracked files — commit or stop.
- `.copier-answers.yml` moves with the update; it is part of the cycle's commit.
- Jumping over a major merges several breaking diffs at once and makes a conflict impossible to
  attribute to a changelog entry — never skip one. Only non-majors, whose manual steps are
  commands by rule, share a cycle.
- `docs/dev/template-changelog.md` is the template's own truth about versions; the
  product's `package.json` version never tells where it is — `_commit` does.
