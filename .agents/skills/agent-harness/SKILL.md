---
name: agent-harness
description: Machine-level mechanics between the agent and this repo — rtk shell compression, skills, hooks, and token economy. Use when shell output looks wrong, installing or removing a skill, or editing a hook.
---

# Harness: rtk, skills, hooks

Machine-level mechanics that sit between the agent and this repo. Nothing here is a code
rule — read it when the tooling behaves in a way the repo doesn't explain.

## Bash goes through rtk

A global hook rewrites shell commands to `rtk <cmd>`, a proxy that compresses output
before it reaches the agent. Registered in `~/.claude/settings.json` (Claude Code) and
`~/.cursor/hooks.json` (Cursor).

**Exempt** (`exclude_commands`), each because compression destroyed evidence:

| Command      | What compression did                                                              |
| ------------ | --------------------------------------------------------------------------------- |
| `git`        | A clean `git status` became "ok"; `git log` dropped merge commits                 |
| `rg`         | Delegated to `grep`, different semantics                                          |
| `npx`, `tsc` | `npx tsc --version` answered "TypeScript: No errors found" instead of the version |

Everything else stays proxied (`cat`→`rtk read`, `ls`, `grep`, `find`, `wc`, lint,
vitest, `docker`, `psql`…) — output arrives reformatted, not in the tool's native
shape. Verified 2026-08-10 on rtk 0.44.2: `pnpm` and `node` are **not** rewritten; file
reads come through complete (`rtk read` defaults to `--level none`); `grep` keeps content
and count but regroups by file.

Odd output? `rtk hook check "<command>"` shows the rewrite, and `rtk proxy <cmd>` re-runs
it unfiltered for comparison.

**The hook is not guaranteed — rtk once vanished from the machine** and the agent kept
blaming compression nobody was applying. Confirm `which rtk` before investigating a
rewrite. If missing: drop the binary from the [`rtk-ai/rtk`](https://github.com/rtk-ai/rtk)
release onto your `PATH` (e.g. a local `bin` directory), then `rtk init -g --auto-patch`
(Claude Code) and `rtk init -g --agent cursor --auto-patch` (Cursor) — both only append
the hook block to existing config.

Config on macOS is `~/Library/Application Support/rtk/config.toml` (**not** the Linux
`~/.config/rtk/`). Reinstalling wipes `exclude_commands` — restore
`["git", "rg", "npx", "tsc"]`. That list takes effect immediately; only registering the
hook needs a Claude Code restart.

## Token economy

Habits that keep long sessions cheap. None change what gets done — only how much output
it takes.

Figures below are the **baseline of 2026-08-17**:

|                                        |                       |
| -------------------------------------- | --------------------- |
| sessions / assistant turns             | 22 / 3.516            |
| cache read (the dominant cost)         | 722M                  |
| average context per turn               | 205k                  |
| floor of a fresh session               | 41k                   |
| the 8 most expensive sessions          | 91% of all cache read |
| shell output that is navigation        | 87% (968 calls)       |
| shell output that is tests + typecheck | 1,1% (35 calls)       |
| `Agent` calls vs. direct navigation    | 52 vs. 968            |

**The dominant cost is session length, not output.** Every turn re-sends the whole
conversation, so a session's price grows with the **square** of its turns: turn 500 pays
for the 499 before it. Four sessions that ran 420–600 turns **without ever compacting**
carried most of the bill on their own, ending at 390–585k of context against a 41k floor.
The 1M window is why: nothing ever forced a break.

- **Compact or clear at a natural boundary — the agent picks which.** Feature committed,
  spec phase closed, or a long bug hunt that ended in a small fix — at those points the
  conversation is pure dead weight (the 50 files read to find the 3 that mattered are
  re-paid every remaining turn). Two exits, same trade-off as a sub-agent: a fresh window
  pays a warm-up (≈46k floor plus reading the plan), a long one pays every turn at a
  multiple of that. `/compact` when the work continues in the same direction and the
  recent turns are still the working set (a follow-up of a few turns, a wave mid-feature
  whose plan is in `tasks.md`) — say what must survive the summary. `/clear` when what
  remains is a new stretch of work (dozens of turns) or the direction changed: the work's
  memory is on disk (`.ca-plans/`, git), so write the Handoff first and give the
  user a **ready-to-paste prompt** for the next session — what to load, checkout and
  branch, the exact next step, the 1–3 constraints that must not be lost. **Never clear
  mid-task** — rebuilding from disk costs more than it saves. The signal comes from
  `session-context-checkpoint.mjs` and the status line, but the judgement about which exit
  fits and where the boundary is stays with the agent, never with a hook.
- **Discovery goes to `repo-scout`, not to the main context.** **87% of all shell output
  is navigation** — 587 search calls and 381 file reads through the shell, against 33 for
  tests and 2 for typecheck. Finding code is the cost here, and delegating tests would
  optimise 1% while destroying the failure evidence. A subagent pays navigation in a
  context that gets thrown away. What it returns is `file:line` plus one sentence, never
  file content. The knowledge is the `repo-discovery` skill — where things live, `grep`
  instead of `rg`, the files that must never be opened, and the two couplings here that
  `grep` cannot see — so Cursor and Codex get it too. `.claude/agents/repo-scout.md` is
  only the Claude Code mechanism on top of it.
  Advisory: `no-huge-reads.mjs` is the only hook here, a size cap on whole reads.
- **Spec execution is delegated from 4 tasks up, in parallel.** In the `ca-full-cycle` skill a
  plan of ≤3 tasks runs **inline in the planning window** (a worker's warm-up costs more than the
  three files it would write), with its gates through the runner and the Verifier still fresh and
  independent. From 4 tasks up the orchestrator dispatches one `worker`
  per cluster — all clusters of a wave at once — each worker **runs its own scoped gate**
  (`cmd > log 2>&1; echo exit=$?`, then `grep -n` on the log) and nests `repo-scout` for a
  question it cannot scope, one Build gate runs per wave through the runner (scoped to the wave's
  touched areas; the full unit suite runs once, at the Reviewer's Final gate, or per wave
  only when the Wave Plan marks shared code), a fresh wave verifier closes each wave and a
  fresh `Reviewer` closes the feature; a fix→re-verify round resumes that same verifier via
  `SendMessage` while it is under its turn budget. **The tier is judgement per dispatch,
  never hard-coded**: every `Agent` call — to a worker, wave verifier or Reviewer, or to
  `repo-scout`/`shell-runner` — carries an explicit `model`, chosen by what that dispatch
  touches (mechanics → haiku, every other first dispatch → sonnet, opus only as an escalation
  after a failure at sonnet or for a P0 plan; Reviewer → opus only for a P0 feature — auth,
  payments, data integrity, or a rule the product's own domain doc marks critical; scout →
  haiku for a pointed question, sonnet for a module map; runner → haiku).
  Waves and clusters are authored in the Plan phase from `Depends on` /
  `Touches` / `Exclusive`. Parallel workers share the checkout, so they commit
  pathspec-limited (`git commit -m … -- <files>`) and never `stash`/`add -A`. Model and
  mechanics: `.agents/skills/ca-full-cycle/references/implement.md` § _Sub-Agent
  Delegation_; workers, wave verifiers and the Reviewer dispatch as
  `Agent(subagent_type: "general-purpose", model: <tier>)` with the card path in the
  payload — there is no per-role agent definition file.
- **The template update runs in `template-updater`.** The `template-behind` hook tells the
  main window to dispatch `.claude/agents/template-updater.md` (sonnet; opus only with
  `escalation:`) instead of running the `template-update` skill inline: a multi-tag update
  is copier output, conflict diffs and several full gates — all of it absorbed in a
  discarded context. The agent stops at a green branch in its own worktree and returns a
  verdict (`DONE`/`UP-TO-DATE`/`NOT-A-CHILD`/`BLOCKED`); the caller merges, so the author
  of the update never merges it.
- **The main window's gates go to `shell-runner`.** Test, typecheck, lint and build are
  delegated to `.claude/agents/shell-runner.md`
  (haiku on almost every dispatch, `Bash` + `Read`). It saves the whole log to a file and returns exit code
  plus the failures **verbatim** — test name, assert message, `file:line` — with the log
  path, so nothing is lost, only kept out of the main context. Measured, this category is
  <1% of shell output (rtk already compresses vitest), so the saving here is small; the
  reason it is delegated is that one unfiltered run can still be tens of thousands of
  tokens. **Two callers only** — the orchestrator's Build gate per wave and the Verifier's
  Final gate: a worker and the Verifier's sensor run their own scoped gates directly,
  because the hop cost more than it saved (2026-08-21: 73 of 196 worker→runner dispatches
  had to be escalated to sonnet just to slice a red log).- **Read run artifacts by section, never whole.** The project's decision log
  (`.ca-plans/DECISIONS.md`) and a run's own `research.md`/`plan.md`/`review.md` — a run's
  `plan.md` carries a `## Handoff` section only while paused or blocked, deleted once acted
  on, never archived — are the most re-read documents here, and each one lands in context
  for the rest of the session. Use `offset`/`limit` or grep for the section — measured habit
  (pre-migration, 2026-08-17) was 150 whole-file reads against 39 with a range. Workers and
  the wave verifier read only their card (`references/cards/*.md`) whole and never the
  project's decision log; the orchestrator reads its current phase reference whole. Measured
  2026-08-20, of the bytes the main window Read after delegating Implement: run/decision
  artifacts 50 % (the heaviest single file alone 577 KB over 31 reads), skill references
  read whole 23 %, chained ranged reads paging through one file 22 %, code 3 % — so
  read the section, not the file.
- **Everything under `.ca-plans/` is English, enforced.** Those are the most re-read files in
  the repo and agents are their only readers; pt-BR tokenizes ~30% heavier, so a decision
  recorded in pt-BR is a surcharge on every Design and every resume for the life of the
  project. `plans-in-english.mjs` (PreToolUse on `Edit|Write|MultiEdit`) blocks a write to
  `.ca-plans/**` whose new text reads as pt-BR prose — pt-BR function words ≥10% of the
  words, or ≥5% with diacritics ≥10%; fenced/inline code and URLs are ignored, `.json` is
  exempt, and fewer than 12 words never trip it. Quoted product strings inside English
  sentences stay under the bar by construction. The rule is Critical Rule 6 of
  `ca-full-cycle` and `.agents/skills/dev-workflow/SKILL.md`; `PLATFORM_SPECS_LANG_OFF=1` disables the
  hook while debugging the harness.
- **Browser inspection: `take_snapshot` first.** The accessibility-tree snapshot costs a
  fraction of a screenshot and is the right input for finding and clicking elements.
  Screenshot only when the question is genuinely visual — color, alignment, design token.
- **Contract questions go through the purpose-built commands.** `pnpm contract:diff` for
  what changed in `openapi.json`, `pnpm contract:consumers` for who consumes an
  operationId. Reading the raw file or its diff is among the most expensive reads in the
  repo.
- **Targeted tests while iterating.** `pnpm vitest run --project api|web <path>`; the full
  suite is a final confirmation, not a first probe. Large vitest runs dump tens of
  thousands of tokens, and rtk has fabricated failures on them before — reconfirm odd
  results with `rtk proxy`.
- **Point at logs, don't inline them.** Save long output to a file and read the relevant
  slice with grep/offset; pasted logs are re-paid as input on every following turn.

## Skills

Skills live in **`.agents/skills/`** — single versioned source, read natively by Cursor
and Codex. Claude Code only sees `.claude/skills/`, which therefore holds nothing but
symlinks to the canonical path (git versions symlinks, so a fresh clone works).

After installing or removing one, run `pnpm skills:sync` — it creates missing links,
replaces a stray copy with a link, and deletes orphaned links.

**Never** edit a skill from inside `.claude/skills/` as if it were your own copy, and
never recreate `.cursor/skills` — Cursor reads `.agents` directly.

## Off-pattern and correct that way

- `.claude/settings.json` and `.claude/hooks/` are Claude Code mechanisms with no
  equivalent in the other harnesses, so they stay where they are.
- `AGENTS.md` is the real file and `CLAUDE.md` a symlink to it — one edit covers all
  three harnesses.

## Repo hooks

- `.claude/hooks/branch-only-in-worktree.mjs` — blocks branch creation in the main
  checkout. Rule in `.agents/skills/dev-workflow/SKILL.md`.
- `.claude/hooks/contract-consumers.mjs` — runs `pnpm contract:consumers` when a
  `*.contract.ts` file is edited. **Claude Code only** — in Cursor and Codex, run the
  command by hand. Rule in `.agents/skills/backend-architecture/SKILL.md`.
- `.claude/hooks/reinject-tripwires.mjs` — re-injects the CLAUDE.md Two standing rules
  section on the next prompt every ~2 MB of transcript growth, so long sessions don't
  drift from the initial instructions.
- `.claude/hooks/edit-reminders.mjs` — on an `apps/web` edit, a pointer to the
  `frontend-architecture` skill (FSD boundaries, no barrels, the Kubb client; the UI kit is
  the product's); on any code edit, the comment policy (the backend handbook is not
  nudged here: `backend-protocol` forces it). Rate-limited per
  session **and per agent** (a subagent gets its own copy) to once every ~2 MB of
  transcript instead of every edit.
- `.claude/hooks/backend-protocol.mjs` — forces the backend protocol on every agent, main
  thread and subagents alike. `mark` (`PostToolUse(Read|Skill)`) records that this agent
  loaded `.agents/skills/backend-architecture/SKILL.md` (a whole Read or the `Skill` tool);
  `gate` (`PreToolUse(Edit|Write|MultiEdit)`) blocks an edit of production `.ts/.tsx/.mts`
  under `apps/api/src/` or a catalog entry's `api/` until it has (specs, `*.test.ts`,
  `testing/`, `test/` and non-TS files pass), always blocks a hand edit of the generated
  `apps/api/src/platform-modules.ts` / `apps/api/src/db/platform-schema.ts`, and then blocks
  the write-time subset of the layer table and Golden Rules the edit would ADD (framework
  imports in `domain/`, layer crossings, cross-module deep imports, RULE A, the root
  connection, `console`, `EventEmitter2`, `Result`/`Either`, `forwardRef`, `tx` in a
  repository signature, a use case without a transaction marker) — a violation already in
  the file never blocks an unrelated edit; `reset` (`SessionStart` `compact|clear`) drops
  the main thread's marker, since the handbook left the context. Per-agent markers in the
  tmpdir; `PLATFORM_BACKEND_PROTOCOL_OFF=1` disables it. **Claude Code only** — in Cursor
  and Codex the rule is the `AGENTS.md` row.
- `.claude/hooks/backend-conformance.mjs` — `track` (`PostToolUse(Edit|Write|MultiEdit)`)
  notes which checkout and files an agent edited under `apps/api/src/`; `verify` (`Stop`,
  `SubagentStop`) then runs the api conformance specs (`module-boundaries`,
  `authz-coverage`, `operation-id`, `transactional-coverage`, `schema-completeness`,
  `check-journal`, `error-namespace`, `maintenance-registry`, `template-kernel-only` —
  those present, ~4 s, no Docker) in that checkout and keeps the agent working while they
  fail and name one of that agent's files (a sibling worker's half-written files only warn),
  offenders and log path in the reason; after 3 blocks, or on a crash, a timeout (90 s run,
  60 s lock wait, under the 300 s hook limit) or missing `node_modules`, it lets the stop
  through with a warning. Serialized per checkout
  (lock in the tmpdir); `PLATFORM_BACKEND_VERIFY_OFF=1` disables only this,
  `PLATFORM_BACKEND_PROTOCOL_OFF=1` both hooks.
- `.claude/hooks/plans-in-english.mjs` — `PreToolUse(Edit|Write|MultiEdit)`: blocks a
  write under `.ca-plans/` whose new text reads as pt-BR prose (thresholds and exemptions in
  [Token economy](#token-economy); constants at the top of the file). Fires in the main
  thread and inside subagents alike; `PLATFORM_SPECS_LANG_OFF=1` disables it. Rule in
  `.agents/skills/dev-workflow/SKILL.md` and `ca-full-cycle` Critical Rule 6.
- `.claude/hooks/docs-stay-lean.mjs` — `PreToolUse(Edit|Write|MultiEdit|Bash)`: blocks a
  handbook edit (`docs/` outside `advisories/`, `CLAUDE.md`/`AGENTS.md`, the
  `.md.jinja` variants included) that grows the file by more than 30 lines or a new handbook
  over 80 lines, and any shell write into those
  files (heredoc, `sed -i`, `tee`, `open(…, 'w')`) so the text always passes through
  Edit/Write. Constants at the top of the file; `PLATFORM_DOCS_LEAN_OFF=1` disables it. Rule
  in `.agents/skills/code-quality/SKILL.md` § Documentation.
- `.claude/hooks/template-behind.mjs` — `SessionStart` and the first `UserPromptSubmit`:
  in a generated product, compares `.copier-answers.yml`'s `_commit` with the latest
  stable `v*` tag of `_src_path` (one `git ls-remote` per 24h per machine, cached in the
  OS temp dir, 8s timeout, silent offline) and names the `template-update` skill when the
  product is behind. Silent in the template repository. Sibling of
  `pending-advisories.mjs`, which does the same for catalog advisories. Rule in
  `docs/dev/template.md`.
- `.claude/hooks/wave-plan-check.mjs` — `PostToolUse(Edit|Write|MultiEdit)` on
  `.ca-plans/*/plan*.md`: re-runs two rules of the Wave/Cluster Cross-Check after every write
  of a plan — sibling clusters of one wave share no path (exact, or glob containment), and an
  `Exclusive: yes` task is alone in its wave — from the `### T<n>` `Touches` fields and the
  `## Wave Plan` table. One stderr line per violation, exit 2; a missing section exits 0.
  Rule in `ca-full-cycle` plan.md § _Cross-check_.
- `.claude/hooks/no-huge-reads.mjs` — blocks reading a file over 100k chars whole, via
  `Read` or via `cat`/`less`/`rtk read`. By **size**, not by a list, so it also catches the
  lockfile, a new drizzle snapshot and an engine fixture. A ranged read (`limit` ≤ 400) or
  a `grep`/`head` passes. The message names the cheap path for each known offender.
  **Claude Code only** — in Cursor and Codex the rule is the never-open list in the
  `repo-discovery` skill.
- `.claude/hooks/session-context-checkpoint.mjs` — warns the agent once the session
  crosses 120k tokens of context, then every +60k, asking it to reach the next natural
  boundary and then choose `/compact` (same direction, recent turns still the working
  set) or `/clear` (new stretch of work or a change of direction — Handoff written, plus
  a ready-to-paste prompt for the next session in the user's language); at 250k it asks
  the agent to stop starting new work and hand off now, `/clear` by default. It only
  measures and reports; it never clears or compacts. Rule in
  [Token economy](#token-economy).
- `.claude/hooks/no-servers-left-behind.mjs` — `SubagentStart` (`arm`), `SubagentStop`
  (`sweep`): an agent leaves no dev server hanging. `arm` records, when the first agent of a
  batch starts, which servers were already alive; `sweep` terminates, when the last one
  exits, every family that appeared since — a `pnpm dev` or `nest start --watch` a worker
  booted and never killed holds the port and keeps compiling until the machine reboots.
  With a sibling still running the sweep is deferred: a fan-out shares the process table,
  and only the last agent out tells a leak from a server another worker is still using. An
  agent that dies without its stop event drops out of the batch after 90 min. Only families
  carrying this session's `CLAUDE_CODE_SESSION_ID` count — a parallel session's are not its own. Per-session
  state in the tmpdir (`platform-servers-<session>.json`), never blocks a stop,
  `PLATFORM_SERVER_SWEEP_OFF=1` disables it — the escape hatch for a server an agent booted
  for the main thread to use.
- `.claude/hooks/kill-orphan-dev-servers.mjs` — `SessionEnd`: the backstop of the one
  above — kills the servers THIS session started (they inherit its `CLAUDE_CODE_SESSION_ID`,
  read from `/proc/<pid>/environ` on Linux, `ps -E` on macOS) in every checkout sharing the
  repo's git dir; another session's servers survive. Test seams: `PLATFORM_PS_OUTPUT`,
  `PLATFORM_KILL_DRY_RUN=1`.
  Detection in `lib/dev-servers.mjs`, shared by both: a process holding a port or a watcher
  (vite, `nest start`, `next dev`, a `--watch` tsc/vitest/jest, nodemon/tsx, drizzle studio,
  `node dist/main`, an attached `docker compose up`), climbing from the leaf to the wrapper
  that owns the port (`pnpm dev`, `concurrently`) to kill the whole family — SIGTERM on the
  leaf alone leaves the wrapper respawning it. A one-shot run (`vite build`, `vitest run`)
  is not a server, and what runs in a **terminal of the main checkout** is the user's and is
  never touched. **Claude Code only** — in Cursor and Codex, kill the server by hand.
- `.claude/hooks/main-sync-guard.mjs` — `SessionStart` (`--session`), `PreToolUse(Bash)`,
  lefthook `post-commit`/`post-merge` (`--git-hook`): blocks landing on (or pushing) the
  default branch while it is behind origin, and reminds that pushing unpushed work is the
  user's call; never pushes. The branch is detected (`PLATFORM_MAIN_BRANCH`, else
  origin/HEAD, else `main`/`master`), never assumed.
- `.claude/hooks/heavy-run-guard.mjs` — `PreToolUse(Bash)`: denies a heavy run (test,
  typecheck, lint, build, contract regen, dev, install) while another one is alive or the
  machine is under load/memory pressure; `--wait` blocks until free. Escape hatch, the
  user's call only: a `PLATFORM_HEAVY_GUARD_OFF=1` prefix.
- `.claude/hooks/commit-no-stubs.mjs` — `PreToolUse(Bash)` on `git commit`: holds a commit
  whose diff adds `.only`, a bare `.skip`/`.todo`, a literal-on-literal `expect`, a "not
  implemented" throw, a lint/ts suppression or an unconditioned `TODO`;
  `PLATFORM_COMMIT_STUBS_OFF=1` prefix on the user's say-so only.
- `.claude/hooks/comment-policy.mjs` — `PostToolUse(Edit|Write|MultiEdit)`: blocks a
  mechanical comment violation (unconditioned `TODO`, `eslint-disable`, banner); any other
  new comment, and an unsourced narrative one ("usually", "legacy"), comes back as context.
- `.claude/hooks/claim-evidence.mjs` — `Stop`: re-opens the turn once when the reply states a
  frequency, history or intent with no source and no hypothesis label;
  `PLATFORM_CLAIMS_OFF=1` disables it.
- `.claude/hooks/findings-filed.mjs` — `Stop`: re-opens the turn once when the reply parks a
  problem or improvement for later ("fora do escopo", "pré-existente", "fica para depois",
  "out of scope", "follow-up"…) and cites no issue (`#<n>`, `/issues/<n>`) — the agent files
  it (`creating-issues` § Mode C, or `platform-feedback`) or says in one line why it is not a
  finding. A sentence naming the user's ledger (Out of Scope, Deferred Ideas, Assumptions,
  `research.md`, `context.md`) is exempt; `PLATFORM_FINDINGS_OFF=1` disables it. **Claude
  Code only** — in Cursor and Codex the rule is the `AGENTS.md` row.
- Tests: `.claude/hooks/__tests__/` — `run-hook.mjs` spawns each hook as Claude Code does;
  `pnpm harness:test`, also a lefthook pre-push step.
- `.claude/statusline.mjs` — status line showing the session's current context, dim below
  150k, yellow above, red above 300k. Both read the exact figure from the last `usage`
  entry in the transcript via `.claude/hooks/lib/transcript-context.mjs` — the file size
  is a bad proxy, since it keeps turns already dropped from context.
