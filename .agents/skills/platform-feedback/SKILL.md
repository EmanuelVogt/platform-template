---
name: platform-feedback
description: Files a platform defect or improvement found while working in a generated product upstream to the template repository, automatically — draft, `pnpm platform feedback --submit` validates scope (platform-owned paths only), scans for secrets and product identity, stamps versions and opens the issue (or comments on an equivalent one). Use the moment a bug or improvement you confirmed belongs to the kernel, harness (skills, hooks, agents, the workflow itself), platform docs, CI/Docker, or an installed catalog entry — never for the product's own business code.
---

# Platform Feedback

The product was generated from `platform-template`. A defect or improvement in
**platform-owned** code (ownership table in `docs/dev/template.md`) is fixed once
upstream and reaches every product via `copier update`. Filing it is part of the work,
not a favour: **you file it on your own**, no approval asked — the validator is the
gate, and the upstream repository is **public**, so what the draft says is what the
world reads.

## When this triggers — and when it must not

- Trigger: while working on any task you **confirm** (read the code, ran the command) a
  bug or a clear improvement in platform-owned paths — kernel `apps/api/src/shared/**`,
  web kernel `apps/web/src/{app,shared}/**`, the harness `.claude/`/`.agents/` (a hook
  that misfires, a skill rule the code contradicts, a gate that lies), platform docs,
  CI, Docker, `scripts/`, or an installed catalog entry from `.platform-modules.lock`.
- File at the next natural boundary — never a detour mid-step, at the latest before the
  turn's final reply. Inside a subagent: never file — report one `Findings:` line; the
  main thread files it.
- NOT for the product's own business code — that is `creating-issues` § Mode C, in the
  product's tracker.
- NOT for something a pending advisory already covers (`pnpm platform status`), a newer
  template tag already fixes (the template-behind hook / `status` output), or a hunch with
  no `file:line` behind it.
- NOT in the template repository itself — there, fix it directly (PR + tag).

## The flow

1. **Duplicate check** —
   `gh issue list --repo <owner/repo> --state open --search "<keywords>" --json number,title,url`
   (the upstream is `_src_path` in `.copier-answers.yml`). An equivalent open issue →
   the draft becomes new evidence for it, sent with `--comment <n>` below.
2. **Draft** at `.platform-feedback/<slug>.md` (gitignored), in English (the upstream
   repo's language), format below.
3. **Submit**: `pnpm platform feedback .platform-feedback/<slug>.md --submit`
   (`--submit --comment <n>` for the duplicate). It validates the scope, scans for
   secrets and for the product's identity (name, slug, repo, domain from
   `.copier-answers.yml`), stamps the installed template and module versions, writes the
   final body to `<slug>.issue.md` and only then runs `gh`. A block lists every reason —
   fix the draft and run again; never route around it. Once the issue is filed (or the
   comment posted) the command deletes both `<slug>.md` and `<slug>.issue.md` — the issue
   is the durable record — and prints the URL on stdout as its only result.
4. **Report** one line in the final reply: `upstream #<n> — <title>` with the URL the
   command printed. `gh` unauthenticated or failing (exit 15): nothing was sent and both
   files stay on disk — say so in that line and hand the user the printed command.

## Draft format

```markdown
---
title: <one line, <=120 chars>
type: bug | improvement
area: kernel-api | kernel-web | harness | docs | ci-infra | catalog/<entry>
paths:
  - apps/api/src/shared/<...>
---

## What

## Evidence

## Suggested fix
```

Evidence rules: platform code only, snippets <= 20 lines, never the product's business
code, its name or domain, business vocabulary, env values, secrets, or real user data.
The validator blocks the obvious leaks (product paths, credential patterns, the
copier answers' identity); it does not replace your judgment about what a snippet or a
sentence reveals — when in doubt, describe the platform mechanism and cut the context.

## Hard rules

- The validator is the only gate: never `gh issue create` upstream by hand, never edit
  `<slug>.issue.md` after the command wrote it.
- A blocked path means the finding is product-owned — re-scope it or take it to the
  product's tracker (`creating-issues` § Mode C).
- One finding per issue; a second finding is a second draft. Findings that share one
  root cause are one finding.
- Never discard a confirmed finding: there is no per-task cap. File every one that passes
  the checks above and list them together (`#<n>`) in the final reply.
