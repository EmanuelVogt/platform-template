---
name: dev-workflow
description: How a change gets from idea to the default branch in this repo — sizing a task, branches and worktrees, commit scope, where specs live, and gates. Use when creating a branch, sizing a task, opening a worktree, committing, or writing a spec.
---

# Workflow: branches, worktrees, commits, specs

How a change gets from idea to the default branch in this repo. Code rules live in
`.agents/skills/code-quality/SKILL.md`; this file is only about the mechanics around
them. The default branch is `develop` in a product, `main` in the template (or `master`);
the hooks resolve it (`PLATFORM_MAIN_BRANCH`, then `origin/HEAD`, then whichever candidate exists).

## Commands

`package.json` scripts are the list. What to run for a change: § Verification. One file: `pnpm vitest run --project api|web <path>`.

## Verification

The one rule for what to run locally; every other skill points here. A push gets a light net
only — lint, typecheck, contract, the conformance specs and the unit tests the diff reaches — and
integration, e2e and coverage wait for the release (§ Gates). The local run covers that gap,
sized by risk and reach: what the change can break, who consumes it, what is already green
since the last edit.

| The change                                                                                    | Run locally                                                                                                       |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Copy, label, styling, a comment, prose in a doc                                               | Nothing — or the one test that asserts that text                                                                  |
| Logic in one module or slice: a column, a filter, a rule                                      | `pnpm vitest run --changed` (every unit test the edit reaches); a `shared/ui` or page file adds `pnpm test:locks` |
| A skill, a hook or an agent file under `.agents/` or `.claude/`                               | `pnpm harness:test`                                                                                               |
| Migration, schema, repository                                                                 | The logic row + `pnpm --filter api db:check:journal` + `pnpm test:int` (Docker) — every int spec, not only yours  |
| HTTP contract (a route, a DTO, a Zod schema)                                                  | `pnpm contract:check` + the logic row for `api` and `web`                                                         |
| Permission, money, data integrity, shared or kernel code, root config, env, a dependency bump | `pnpm check` + `pnpm test`; `pnpm test:coverage` (Docker) when persistence or an e2e flow is in reach             |

The rows are guidance, not a fixed gate: judgement moves a change up a row whenever its reach is
wider than it looks.

- **Show first, prove once.** In adjustment rounds the user sees the change before any long check.
  Checks still owed run once, when the round closes; a green run stands until an edit it covers.
- **Say what ran.** The final reply carries one line: what ran, what was skipped and the reason.
  A check that did not run is never reported as passed.
- **A Small task** (§ Sizing a task) runs outside `ca-full-cycle`: no wave verifier, no Reviewer —
  this section is its whole verification. Inside the pipeline the same judgement is made once, at
  Plan (`ca-full-cycle` SKILL.md § _What to test, when to gate_).

## Commit scope

**One scope per commit.** `feat` / `fix` / `refactor` never mix in one commit or one
merge. Surgical edit, never a rewrite.

**Contract regen gets its own commit.** `pnpm contract` reorders imports across ~749
files in `generated/`; mixed into the commit of the real change, that churn buries the
diff any reviewer — human or agent — has to read.

## Sizing a task

**Small — commit straight to the default branch, no worktree.** Requires **all** of: ≤ ~5 files; one
area only (one `api` module **or** one `web` slice, never crossing apps); one atomic
commit; no migration; no contract (Zod/OpenAPI) or DB schema change; trivially
reversible.

**Medium/large — isolated worktree with its own branch.** **Any** of: crosses `web` +
`api`; touches contract, migration or schema; new module or feature; cross-module
refactor; doesn't fit one clean commit.

## A branch is only born inside a worktree

Lock: the PreToolUse hook `.claude/hooks/branch-only-in-worktree.mjs` blocks
`checkout -b`/`-B`, `switch -c`/`-C`, `git branch <name>` and `checkout|switch <ref>` (a ref
that resolves to a commit; restoring a path stays free) outside a worktree.

**One location: `.worktrees/<slug>` at the repo root.** It is the only path covered by
the **versioned** `.gitignore`, so it holds on any machine for any agent. Not
`.claude/worktrees/` (ignored only through the local `.git/info/exclude`, which no clone <!-- audience-contract: .claude/worktrees/ — anti-example naming the wrong location, not a path that should exist -->
inherits) and not a sibling directory. Cursor and Claude Code use the same place.

```bash
git worktree add .worktrees/<slug> -b <branch> <default-branch>
git worktree move <src> <dst>     # moving an existing one
```

To run the app there: `pnpm dev:setup` inside it (own ports, database and cookies; `docs/dev/local-environment.md`).

**Closing a worktree:** merge locally into the default branch; the run's own closeout — `.ca-plans/<feature>/`
stays where it is, `plan.md`'s header flips to `Status: Done` — happens in place. **Never** move or rename the run's folder: nothing moves,
nothing renames (the closeout only deletes a UI run's `design/*.stories.tsx`) — a finished run is found by its `Status:` line, not by which directory it sits in.

## Run artifacts live in `.ca-plans/`, on the default branch

Every run lives at `.ca-plans/<feature>/{research,plan,review}.md` (segmented runs: `plan-NN.md`)
from Research through Done — completion is a `Status: Done` line, never a move. Project decisions in `.ca-plans/DECISIONS.md`.

**Every run artifact is born in the main checkout's `.ca-plans/` and committed to the default branch
when its phase closes** — plain docs clear the small-task bar, and untracked files on
it have already been lost to another session's checkout. Never in a worktree's
`.ca-plans/`, where they stay invisible to other sessions until the merge; the worktree
carries code only.

Run artifacts and every payload to a sub-agent are written in **English** (`plans-in-english` blocks
a `.ca-plans/` write that reads as other prose); the product locale is for the chat reply only.
Only a product string or a domain term with no English equivalent is quoted as is.

**A handoff says what is left, not what was done.** Every agent that picks up the run re-reads
the `## Handoff` section of `plan.md` whole — context that doesn't change a decision is a
permanent tax. Act on it, then delete it: it describes a moment, not the run, and is never
archived. Workers and the wave verifier never read `DECISIONS.md` — the orchestrator pastes any
decision they need as one line.

**Execute** is delegated to parallel workers, pathspec-limited commits, no `stash`/`add -A`:
see `ca-full-cycle` SKILL.md § Sub-Agent Delegation.

## Never scratch inside `apps/`

The `api` Vitest project collects **every** `*.spec.ts` under `src/` (`include` in
`apps/api/vitest.config.mts:20`), so a forgotten probe joins the real suite and shifts the count,
breaking any gate that relies on a stable one. Probes, throwaway scripts and temp files
go to the session scratchpad or to a worktree.

**Before measuring test counts, confirm `git status --short` is clean.** An untracked
file you didn't create signals another session in flight, not your mess to delete.

## Gates

**Pre-push (lefthook).** `git push` runs, in order, `migrations` (journal check) →
`typecheck` (`turbo typecheck`) → `lint` (`turbo lint`) → `harness` (`pnpm harness:test`),
and fails on the first failing step. Coverage runs in the release full suite, not here.
Self-installs on `pnpm install` (`prepare` script). Emergency escape: `git push --no-verify`
(the prod build still typechecks).

**CI.** `.github/workflows/ci.yml` runs the light gate on every PR and push to the default branch: `light` (lint, typecheck, migrations journal, `contract:check`, `test:locks`, then `vitest --changed` — only the unit tests the diff reaches) and, when a migration or `src/db/` changed, `database` (`pnpm test:int`). A change of only `.md` or `.ca-plans/` files skips both jobs. On push to `develop` it builds both images in parallel with the gate — always, docs included: the release promotes the image of the top commit — and moves `:staging` and redeploys only once the gate is green. The full suite runs at the release: `release.yml` calls `full-suite.yml` (`quality`, `tooling`, `test-coverage`) before tagging, only from the `production` branch; `gh workflow run full-suite.yml --ref develop` rehearses it before promoting. Template-only gates (`catalog:*`, `test:scripts`, `template:smoke`) live in `template-ci.yml`, which a product does not receive; it checks only the catalog entries the diff reaches and leaves the matrices to a release running on the same commit.

A **local commit triggers neither gate.** What to run before asking for review: § Verification.

**Deploy.** In a product, a push to `develop` = staging; `pnpm release` fast-forwards
`production` to `develop` = full suite, tag, production
(`docs/dev/deploy.md#deploy-flow`, operational access in `.agents/skills/infra/SKILL.md`).
An agent never pushes the default branch on its own, never runs `pnpm release` and never
moves a deploy branch — those are the user's acts; the agent stops at the local commit and says so.
