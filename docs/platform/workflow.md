# Workflow: template-only mechanics

Applies only inside `platform-template`; read
[`dev-workflow`](../../.agents/skills/dev-workflow/SKILL.md) first for the shared rules.

## No pull requests for our own work

Work merges **locally into `main`** — no PR, no push-then-review. PRs exist only as the
CI trigger (`.github/workflows/ci.yml` runs on `pull_request`) and for external
contributors ([`issue-tracker`](../../.agents/skills/issue-tracker/SKILL.md.jinja)).

## Branching in the shared checkout

The main checkout is shared between agents: creating or switching a branch there moves
HEAD under whoever works on `main`. Either the task is small and the commit goes straight
to `main`, or it gets a worktree and the branch is born in `git worktree add`.

Branch from local `main`, never `origin/main` (the flow is local merge without push, so
`origin/main` is stale: `git rev-list --count origin/main..main` > 0). A worktree born from
the wrong base is fixed with `git rebase main` inside it.

## Releases are cut here, never in a product

`pnpm platform release` refuses to run in a product (no `catalog/`); a product consumes
versions with `copier update`. In the template an agent may run
`pnpm platform release --push` on its own: it dispatches `template-release.yml`, which
gates that exact commit, tags it and publishes the GitHub Release. The tag is never local —
the `platform-release-guard` hook blocks a hand-made `vX.Y.Z` tag, a tag push and
`gh release create`. Routine: the `template-release` skill.
