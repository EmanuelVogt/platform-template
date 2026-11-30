# Workflow: template-only mechanics

Mechanics that apply only inside `platform-template` itself, split out of
[`dev-workflow`](../../.agents/skills/dev-workflow/SKILL.md) — a generated product never ships this
file. Read that one first for branch, commit, worktree and spec rules shared by both.

## No pull requests for our own work

Work merges **locally into `main`** — no PR, no push-then-review. The recent history is
all `merge:` commits made on this machine.

PRs still exist in two narrow roles, and neither changes the flow above:

- **CI trigger** — `.github/workflows/ci.yml` runs on `pull_request` as well as on push
  to `main`.
- **External contributors** — see [`issue-tracker`](../../.agents/skills/issue-tracker/SKILL.md.jinja).

## Branching in the shared checkout

The main checkout is **shared between agents**: creating or switching a branch there
moves HEAD under whoever is working on `main` in parallel. There is no middle ground —
either the task is small and the commit goes straight to `main`, or it gets a worktree
and the branch is born in the `git worktree add` command.

**Branch from local `main`, never `origin/main`.** The flow is local merge without push,
so `origin/main` runs dozens of commits behind — it has been 53 behind, with a whole
feature living only locally. Check with `git rev-list --count origin/main..main`; `> 0`
means it is stale. A worktree already born from the wrong base, carrying only spec/doc
commits, is fixed with `git rebase main` inside it.

## Releases are cut here, never in a product

`pnpm platform release` ships with the CLI but refuses to run in a product (it probes
for `catalog/`, which only the template has) — a product consumes versions with
`copier update`, it does not publish them.

In the template, `pnpm platform release --push` runs the preflight for the changelog's
top section, pushes `main` and dispatches `template-release.yml` for `HEAD`; an agent may run it
here on its own (the owner's 2026-08-25 ruling, template-only — in a product, push is
deploy and stays the user's act). The run gates that exact commit and tags it, then
publishes the GitHub Release from the changelog section — so a tag that exists was green,
and `main` keeps moving while the gate runs. Nothing is locked or frozen: the `release`
concurrency group queues a second dispatch, whose preflight then finds the tag and stops.
The tag is never local — the `release-guard` hook blocks a hand-made `vX.Y.Z` tag, a tag
push and `gh release create`. Routine: the `template-release` skill; contract: AD-041.
