# Codex executor and foreign-harness Implement (opt-in)

Read only when the user picks Codex as the executor or runs Implement outside Claude Code. The default pipeline never needs it.

## Codex as the executor — native dispatch

When the user picks Codex as the executor, the orchestrator stays here and only the **workers**
move: each cluster runs in Codex CLI through `codex exec`; wave verifier, Reviewer, fix routing
and QA stay in Claude Code, unchanged.

- **Payload** — the implement.md § 1 form, written to a file (`$TMPDIR/codex-workers/<slug>-w<w>-C<k>.md`),
  `Tier` line dropped (the tier travels as the script's argument instead), two lines first: `You run under codex exec — nobody answers questions:
decide within the brief or stop with the card's STOPPED line.` · `A heavy command queues
inside the heavy-run guard hook (the call just takes longer, up to 10 min); only after a deny run the
guard with --wait 30, then retry. A run that names a test file is never blocked.`
- **Dispatch** — `bash <skill dir>/scripts/codex-worker.sh <checkout> <label> <low|mid|high> <payload file>`,
  Bash with `run_in_background: true`, one per cluster, same ≤4 cap. The tier is the same
  judgement as a Claude dispatch (SKILL.md § Sub-Agent Delegation — mid always first, high escalation-only); the
  script maps it: low → `gpt-6-luna`/low effort · mid → `gpt-6-sol`/medium · high →
  `gpt-6-astra`/high. The mapping lives only in the script. The script is the only door:
  never `codex` raw, never its flags by hand. Its **auth lock** refuses unless Codex is logged in
  with the ChatGPT plan — an API key would bill per token; never bypass it, never set a key, never
  touch the login. It needs a Bash permission rule for itself; a denial → one chat line, run on
  Claude workers.
- **Collect** by the script's last line, `CODEX_RESULT:`:

| Result      | Orchestrator does                                                                                                                                                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ok`        | The printed last message is the worker's compact summary — route it like any summary. Tokens + seconds from the `[label]` line go into the wave row (plan-quota tokens, not dollars).                                                                                                                                                                                          |
| `limit`     | **Continue in Claude, never wait for the quota.** Re-dispatch this cluster as a Claude `Agent` worker (mid), payload prefixed `Codex hit its plan limit mid-cluster: diff what landed (git log <wave start>..HEAD -- <Touches>, git status) vs intended, repair, continue.` Every later cluster of the run goes to Claude workers too — no Codex retry this run. Not a strike. |
| `auth-lock` | The whole run on Claude workers; one chat line with the reason. Fixing the login is the user's call.                                                                                                                                                                                                                                                                           |
| `failed`    | The implement.md § 4 "worker silent / died" route, re-dispatched as a Claude worker (a Codex run cannot be resumed by `SendMessage`).                                                                                                                                                                                                                                          |

- **Resume / fix rounds** (`gate-failed`, verifier gaps) while Codex is healthy: a new
  `codex-worker.sh` run, fresh label, payload = the original + the blocker and the previous summary
  pasted first. Strikes and tier escalation count as in implement.md § 4 — the second failure at a tier
  re-runs at the next tier up (mid → high; Codex takes no effort setting, so the effort half of
  the ladder is skipped); a failure past high goes to a Claude worker at high/high.
- **Record** in `plan.md`'s header `Executor: Codex` — on a fallback, `Executor: Codex → Claude
from wave <w> (<limit|auth-lock|failed>)`, one edit, and one chat line to the user.

## Implement in a foreign harness (Codex CLI, Cursor) — Review comes back here

`.agents/skills/` is shared, so a window outside Claude Code can read this skill and run Implement
from `plan.md`. What it cannot run is the close: **Review always returns to Claude Code** — the
fresh Reviewer, the tier-per-dispatch economics and the sub-agent contract exist only here, and a
window that authored the code cannot be its own independent reviewer (Rule 5). A foreign window
therefore owns Implement and nothing past it.

Its last act, after the last task is committed and every wave gate the plan names is green: set `Status: Review` in
`plan.md`, tell the user **in their language** that the review is done in Claude Code, and print
ONE ready-to-paste block for a fresh Claude Code window (suggest `/clear` or a new session first).

```
Resume ca-full-cycle for feature <slug> at Review — checkout <abs path>, branch <branch>.
Read .ca-plans/<slug>/research.md whole (ACs + proofs) and plan.md "## Wave Plan".
Implement ran in <Codex CLI | Cursor | …>, not here — no wave-verifier evidence in this window.
Commit range: <first>..HEAD. Final gate: `<cmd>` — not run here. Wave gates: <green | red: what failed>.
Pre-run test count: <n>. P0: <yes|no>. Light (≤3 tasks): <yes|no>.
Known flaky: <file:line list | none>. Plan deviations: <one line | none>.
Reviewer: <yes | waived — reason, from the plan header>.
Close per references/review.md § 1 (§ 1a when waived), then run QA.
```

Every field is something only the executing window knows — without them the Reviewer starts blind
and re-derives from git what was already in hand. Never hand back a run whose wave gate is red without
saying so on the `Wave gates` line: a silent red ships a stale green to the human. The Final gate
runs in the Claude Code window, once (SKILL.md § _What to test, when to gate_).
