# Review + QA — independent close, human judgement

Two closes, in order: the **Reviewer** (AI, fresh, independent — the last machine check) and
**QA** (the human — the first human contact since the brief). The Reviewer runs unless Plan waived
it (SKILL.md § _When the Reviewer is waived_) and is never prompted; QA is never skipped on the
pipeline's own judgement.

## 1. The Reviewer — fresh, author ≠ reviewer

Waived in the `plan.md` header → § 1a instead. Otherwise, after the last wave closes, set `Status: Review` in `plan.md` and dispatch ONE fresh
Reviewer. Tier: **mid/high by default, high/xhigh for a P0 run** (SKILL.md § _Sub-Agent
Delegation_) — with no human plan gate upstream, this is the only deep independent read before a
person sees the work. It runs alone, nothing in flight.

```
Review feature <slug> — checkout <abs path>, branch <branch>. Card first, whole:
<skill dir>/references/cards/reviewer.md. research.md (ACs + proofs) is the truth; plan.md
"## Wave Plan" for the task map. Commit range <first>..HEAD. Final gate (<scoped|full>): `<final cmd>`;
pre-run test count <n>. P0: <yes|no>. Light: <yes|no>.
[Known flaky: <file:line list from worker summaries — evidence from these counts as zero>.]
[Already probed: <per wave: T<n> file:line, killed> — aim the sensor where no verifier looked.]
[Last wave: T<n>… — no verifier read it.] [Inline fixes to re-check: <hash — gap>.]
Tier: <high|mid>/<effort> — <reason>. Return: compact verdict per the card, ≤1.5 kB.
```

The card holds the process (AC evidence check, self-run Final gate, discrimination sensor,
single write of `review.md`, scope containment). The orchestrator only routes the outcome:

- **PASS with no commit after the Final gate** → set `Status: QA` in `plan.md`, go to § 2.
- **PASS reached after fix rounds** → one closing gate first (the orchestrator, directly,
  log-on-disk): the Final gate's scope over the fix range — the whole suite again only when the
  plan chose a full Final gate. Green → `Status: QA`; red → the failures are new gaps and the
  loop continues (they count toward the 3). Without this, everything committed after the Final
  gate ships to the human on a stale green.
- **FAIL** → a small gap is fixed inline (implement.md § _Small gap_); the other ranked gaps become fix
  tasks, clustered and dispatched like any wave (wave verifier included, every fix cluster a new `running` row in the Wave Plan), then **resume the same
  Reviewer** with the fix range — it re-checks gap rows only; the closing gate above replaces its
  Final-gate re-run. Bounded to 3 fix→re-review rounds, then escalate with the verdict.
- **Every fix round names its cause — one tag in the Status cell of the fix's Wave Plan row**
  (plan.md § _Template_ shows both forms: a fresh fix cluster and a resumed worker), written when
  the round is dispatched, for wave-verifier rounds and QA fixes alike: `brief` (the AC was
  imprecise or wrong) · `plan` (wrong decomposition, a missing `Touches`, the wrong proof) ·
  `worker` (the task was clear and the code is wrong) · `test` (a weak or flaky test) · `review`
  (the gap was not real — a verifier or the Reviewer over-reached). The tally is what the budget
  escalation below presents.
- **Run budget: 5 fix rounds, counted across every wave and the Review.** The bounds of 3 per
  wave and per Review still hold; a sixth round is never dispatched — it is a Rule-1 escalation
  whatever its source. Present the cause tally and the open gaps, and the user picks: continue, re-plan what
  is left, or amend the brief. A run that keeps failing is usually wrong upstream, and one more
  fix dispatch will not find that. QA rounds are outside this budget — the human owns that loop.
- **`Trim:` lines in a verdict are never a FAIL.** They name tests the Reviewer judged redundant
  (SKILL.md § _What to test, when to gate_). A fix round is already happening → remove them in
  it. Otherwise list them in the QA handoff, one line each, and the user decides — never spend a
  dispatch on a trim alone.
- **A verdict ending in `HANDOFF:` is not final** — dispatch a continuation Reviewer with the
  evidence-file path (card § _Turn budget_); never route a partial verdict to QA.

## 1a. Close without a Reviewer — waived runs only

The orchestrator, directly, after the last wave closes (`Status: Review`):

1. **Waiver check.** `git diff --name-only <first>^..HEAD` against the never-waived list, plus the
   summaries for deviations and fix rounds. Any hit → revoke: write `Reviewer: yes — <reason>` in
   the header and go to § 1.
2. **Final gate, once**, log-on-disk, at the scope Plan chose. Red → revoke, go to § 1.
3. **Evidence per AC**, by its declared proof (reviewer card, step 1). An AC with no evidence →
   revoke, go to § 1. No mutants: the author probing its own tests proves little.
4. **Write `review.md`**: `Reviewer: waived — <reason>`, the evidence rows, the gate exit, the
   commit range, an empty `## QA Log`. Then `Status: QA`, § 2.

The QA handoff says it in the `Checks:` line: no independent review ran, and why. A broken-vs-AC
finding at QA revokes the waiver: a fresh Reviewer closes the run after the fix.

## 2. QA handoff — the human returns

**Agent QA first (standing user rule, 2026-09-25).** Every QA step the orchestrator can execute
itself, it executes before the handoff — real browser (headless Chrome over real markup + built
CSS, or the running app), API calls, DB queries, screenshots it reads back — and records the
evidence in `review.md` § QA Log. The human script keeps ONLY what strictly needs a person: a step
no agent can perform (real device, third-party account, physical world, credentials the agent
lacks) or a subjective acceptance where the user's opinion IS the verdict (look and feel, copy
tone, "is this what I wanted"). Everything the agent proved is shown as one evidence line per AC,
never re-asked. Nothing left for a person → no script: evidence summary + ask for "qa ok".

**Visual acceptance ships as a Storybook link (standing user rule, 2026-12-01; supersedes the
2026-09-30 screenshot rule).** When the subjective part is how a screen looks and the screen is a
story, the orchestrator makes sure the Storybook dev server runs from the run's checkout (reuse
one already serving it, else start it in the background), confirms each story id in its
`index.json`, and hands the user one `http://localhost:<port>/?path=/story/<id>` link per screen,
alone on its line, with what to judge in it ("o subtítulo do drawer nomeia o público?").
Screenshots stay agent-side evidence (wave verifier, L-02), never handed over in place of the
link. A screenshot reaches the user only for a screen with no story; a step stays in the script
only where neither carries the judgement: interaction feel, a real device, the user's own
browser state.

**QA is desktop-first (standing user rule, 2026-10-07).** Link the desktop stories; mobile
stories or screenshots only when the user asks for them in that feature. Mobile checks that are
not a print (`probe:overflow`, element measurements) still run.

Announce completion in ONE compact block (user's language): what shipped (per AC, one line), the
Reviewer's verdict line (or the waiver and its reason), then the **QA script** — generated from the ACs, not from the
implementation. An AC whose declared proof is `qa` has no other evidence — the Reviewer left its
row `qa — pending` — so it is always covered here, by the agent's own evidence or by a step of
the script, and its row is closed in the QA Log:

```
QA — [feature]
Setup: [commands/state needed once, if any]
1. [user action] → expected: [observable outcome]        (AC-01)
2. …
Not in this run: [Out of Scope, one line — resets expectations before they become findings]
Checks: [what ran — Final gate scoped|full, closing gate — and what was skipped, with the reason; a waived Reviewer is named here]
Reply "qa ok" to close, or the item numbers that failed + what you saw.
```

UI run: the QA script lists each `Screens/<slice>/<Page>` story to open in Storybook, one step
per screen.

Rules: only steps that survive the agent-QA filter above become steps (machine-proved ones — `gate`, internal `test` — are
already evidenced in `review.md`; do not ask a human to re-prove them). All ACs machine-proved,
nothing observable → there is no script: present the per-AC evidence summary instead and ask for
the explicit close — "qa ok" still closes. Steps are concrete actions
with concrete expected outcomes; a step the user cannot execute from the script alone is a bad
step. ≤10 steps — past that, group by flow.

## 3. Correction loop — triage every finding, one route each

| Finding                                                   | Route                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Broken vs. an AC** (the brief promised it, it fails)    | Fix task(s) → worker (resume the owning one) or inline if trivial, every fresh fix cluster a new Wave Plan `running` row → wave verifier on the fix → resumed Reviewer re-checks the affected AC rows → re-issue only the affected QA steps.                                  |
| **New or changed behavior** (the brief never promised it) | Delta research: 1 round of grill questions max → append D-nn / AC-nn to `research.md` → mini-plan (usually ≤3 tasks, light path) → implement → Reviewer resumed on the new ACs. Never absorb it silently as a "fix" — it is scope, and it gets the same machinery scope gets. |
| **Works as specified but the user dislikes it**           | Show the AC + `review.md` evidence in one line; the user chooses: keep, or route as a change (row above). Never relitigate silently, never defend the code.                                                                                                                   |

Fix machinery inherits every Implement rule (bounded 3 attempts per fix, tier escalation, git
protocol). QA rounds themselves are unbounded — the human closes the loop, not a counter. Log each
round in `review.md` under `## QA Log` — one line per finding, in the § 3.5 marker format,
orchestrator writes it.

## 3.5. QA retro — every escaped bug leaves a guard

A finding from § 3's first row (broken vs. an AC) that shipped through Implement and Review is an
**escaped bug**: the pipeline had two machine checks and missed it. Its fix is not closed until
the retro closes — three outputs, written with the fix, never deferred:

1. **Root cause, one line** — the pattern, not the instance.
2. **A guard, on the highest layer the pattern admits** — `type` (the compiler forbids it) >
   `test` (regression in the fix commit) > `static-guard` (a check-script rule) > `tripwire` (a
   one-line rule re-read every session) > `lesson` (nothing automatable — the entry says why).
   The guard lands in the same fix cluster as the fix itself.
3. **A ledger line** in `.ca-plans/LESSONS.md` (format in SKILL.md § _.ca-plans Structure_). A
   recurring pattern is never a new line — increment its `hits` and escalate per SKILL.md.

Findings routed as scope (§ 3 row 2) or preference (row 3) take no retro. Every QA Log finding
line carries a closing marker:
`- F<n> · round <k> · <finding> · route: <broken-vs-AC | new-behavior | preference> · <fix commits> · → <L-nn | brief-error | preference>`.
`brief-error` closes a finding whose AC was itself wrong (nothing to guard — the brief is amended);
a `route: broken-vs-AC` line closes with `L-nn` or `brief-error`, never `preference`. A
`Status: Done` with an unmarked or mis-marked finding line is an unfinished retro — the
`qa-retro-ledger.mjs` hook blocks it.

## 4. Closeout — on "qa ok"

1. Any fix commit since the last gate run (Final or closing) → ONE closing gate, at the Final
   gate's scope over the range not yet gated (log-on-disk); red →
   back to § 3, the finding is real.
2. `plan.md` header → `Status: Done` (after step 4 for a UI run); `review.md` QA Log closed with the final round, every
   finding line carrying its § 3.5 marker.
3. Segmented run (`research.md` § Segments): mark this segment's line, then author the next
   segment's plan (plan.md § 0) — the confirmed brief is the standing authorization; the next
   human contact is that segment's QA.
4. UI run (design-loop): retire the proposal in the closeout commit — delete
   `.ca-plans/<slug>/design/*.stories.tsx` and helper modules only they import; the `AC-<nn>.png`
   snapshots stay. Segmented run: at the last segment (the proposal is shared). The
   `proposal-retired` hook blocks run-level `Status: Done` while one remains.
5. One closing line: commit range, AC count delivered, the issues filed from `Findings:` during the
   run (`#<n>` list, or none), anything consciously left in Assumptions or Out of Scope that the
   user may want as a next run.

Nothing moves, nothing renames — except step 4, which deletes the proposal. Merging/pushing stays the user's call — finished work is not
permission to push (offer only if the project's own flow says so). Once the merge lands — by
the user, or by you on their word — close the checkout in the same turn: `git worktree remove
.worktrees/<slug>` and delete the local branch (dev-workflow skill § A branch is only born inside a
worktree).
