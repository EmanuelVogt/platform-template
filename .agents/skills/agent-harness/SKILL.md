---
name: agent-harness
description: Machine-level mechanics between the agent and this repo — rtk shell compression, skill symlinks, the hook inventory and token-economy habits. Use when shell output looks wrong, installing or removing a skill, or editing a hook.
---

# Harness: rtk, skills, hooks

Not a code rule — read it when the tooling behaves in a way the repo doesn't explain.

## Bash goes through rtk

A global hook rewrites shell commands to `rtk <cmd>`, a proxy that compresses output. `exclude_commands`
must list `git`, `rg`, `npx`, `tsc`, `prettier`, `eslint` and `lint`: compression destroyed evidence and
reported success on failing gates. `pnpm exec prettier --check` and `pnpm lint` are rewritten to
`rtk prettier` / `rtk lint`; `node` is not. A gate verdict comes from the exit code; on any mismatch
between the text and the exit code, re-run with `rtk proxy <cmd>`. Odd output: `which rtk`, then `rtk hook check "<cmd>"` shows the rewrite
and `rtk proxy <cmd>` re-runs it unfiltered. Use `rtk proxy` for any command whose exit code or
exact output you rely on.

## Token economy

A session's cost grows with the square of its turns: every turn re-sends the conversation.

- **Compact or clear at a natural boundary** (feature committed, plan phase closed, a bug hunt that
  ended in a small fix), never mid-task. `/compact` when the same work continues; `/clear` for new
  work, after writing the Handoff to disk and giving the user a ready-to-paste prompt.
- **Discovery goes to `repo-scout`**, which returns `file:line` plus one sentence, never content.
  The knowledge is the `repo-discovery` skill; `.claude/agents/repo-scout.md` is the Claude Code
  mechanism.
- **Gates go to `shell-runner`** (`.claude/agents/shell-runner.md`): full log to a file, exit code
  and failures verbatim back. A worker, a wave verifier and the Reviewer run their own gates directly.
- **Template updates run in `template-updater`** (`.claude/agents/template-updater.md`), which stops
  at a green branch in its own worktree; the caller merges.
- **Read run artifacts by section**, never whole (`offset`/`limit` or grep): `DECISIONS.md` and a
  run's `research.md`/`plan.md`/`review.md` are the most re-read files.
- **Agent tiers**: every `Agent` call carries an explicit `model`; the policy is
  `ca-full-cycle` SKILL.md § Sub-Agent Delegation.
- **Contract questions**: `pnpm contract:diff` and `pnpm contract:consumers`, never the raw
  `openapi.json`.
- **Targeted tests while iterating** (`pnpm vitest run --project api|web <path>`); how far to
  widen before review: `dev-workflow` § Verification.
- **Browser inspection**: `take_snapshot` first, a screenshot only for a genuinely visual question.
- **Point at logs, don't inline them**: long output goes to a file, read the slice with grep.

## Skills

Skills live in `.agents/skills/` (read natively by Cursor and Codex). `.claude/skills/` holds only
symlinks to it. After installing or removing one, run `pnpm skills:sync`. Never edit a skill through
`.claude/skills/` as if it were a copy, and never recreate `.cursor/skills`.
`.claude/settings.json` and `.claude/hooks/` are Claude Code only. `AGENTS.md` is the real file and
`CLAUDE.md` a symlink to it.

## Repo hooks (`.claude/hooks/`, tests in `__tests__/`, `pnpm harness:test`)

Each hook is Claude Code only; in Cursor and Codex the rule is the `AGENTS.md` row. The header of
each file holds the thresholds and its `PLATFORM_*_OFF` switch (a human's debugging aid, set in the
user's own shell, never typed by an agent).

| Hook                      | Event                             | Does                                                                                                                                                                                                                                                            |
| ------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend-protocol`        | Pre Edit/Write, Post Read/Skill   | Blocks a production edit under `apps/api/src` or a catalog `api/` until the agent loaded `backend-architecture` (and `frontend-architecture` for `apps/web-*/src`); blocks write-time layer violations the edit would add; blocks hand edits of generated files |
| `backend-conformance`     | Stop, SubagentStop                | Runs the api conformance specs in the edited checkout; keeps the agent working while they fail on its own files (3 blocks max)                                                                                                                                  |
| `plans-in-english`        | Pre Edit/Write                    | Blocks a `.ca-plans/` write that reads as pt-BR prose                                                                                                                                                                                                           |
| `docs-stay-lean`          | Pre Edit/Write                    | Blocks a handbook edit that grows it past the cap or adds rationale prose; ledgers and `docs/adr/` records are exempt (`code-quality` § Documentation)                                                                                                          |
| `wave-plan-check`         | Post Edit/Write                   | Re-checks a `plan*.md` wave table: sibling clusters share no path, an `Exclusive` task is alone in its wave                                                                                                                                                     |
| `qa-retro-ledger`         | Pre Edit/Write                    | Blocks `Status: Done` while a QA Log finding lacks its retro marker                                                                                                                                                                                             |
| `proposal-retired`        | Pre Edit/Write                    | Blocks run-level `Status: Done` while `.ca-plans/<slug>/design/*.stories.tsx` still exists                                                                                                                                                                      |
| `contract-consumers`      | Post Edit/Write                   | Adds the consuming front files as context when a `*.contract.ts` changes                                                                                                                                                                                        |
| `no-huge-reads`           | Pre Read, Bash                    | Blocks reading a file over 100k chars whole; names the cheap path                                                                                                                                                                                               |
| `commit-no-stubs`         | Pre Bash (`git commit`)           | Holds a commit whose diff adds `.only`, bare `.skip`/`.todo`, a literal-on-literal `expect`, a suppression or a bare TODO                                                                                                                                       |
| `heavy-run-guard`         | Pre Bash                          | Queues a heavy run (suite, typecheck, lint, build, install, `git push`) until the machine is free, up to 10 min; a run that names a file and `test:locks` never wait                                                                                                                                                                       |
| `branch-only-in-worktree` | Pre Bash                          | Blocks branch creation in the main checkout (`dev-workflow`)                                                                                                                                                                                                    |
| `main-sync-guard`         | SessionStart, Pre Bash, git hooks | Blocks landing on or pushing the default branch while behind origin; never pushes                                                                                                                                                                               |
| `platform-release-guard`  | Pre Bash (template only)          | Blocks hand-cutting a `vX.Y.Z` tag or `gh release create`; `template-release.yml` cuts it                                                                                                                                                                       |
| `product-hooks`           | every event                       | Runs the product's own hooks from `.claude/product-hooks/<Event>/*.mjs` (first exit 2 blocks) — the seam that keeps `settings.json` and `.claude/hooks/` untouched by the product                                                                               |
| `platform-status`         | SessionStart                      | In a product: names `template-update` when behind the latest tag and lists pending advisories                                                                                                                                                                   |
| `reinject-tripwires`      | UserPromptSubmit                  | Re-injects the standing rules once per token bucket past 120k of context                                                                                                                                                                                        |
| `server-sweep`            | SubagentStart/Stop, SessionEnd    | Terminates dev servers the session or subagent left behind                                                                                                                                                                                                      |

`.claude/statusline.mjs` shows the session's context size (dim below 150k, yellow above, red above
300k), read from the last `usage` entry via `.claude/hooks/lib/transcript-context.mjs`.
