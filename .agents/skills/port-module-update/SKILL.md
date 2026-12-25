---
name: port-module-update
description: Bring an installed catalog module up to the catalog version with `pnpm platform module update`, and settle the files it cannot decide. Use when a newer module version exists, or when the command stopped on a conflict.
---

# Port Module Update

`pnpm platform module update <name>` does the port: it compares the installed version, the new one
and the file in the product. What the product never touched is replaced, what it edited goes through
a three-way merge. This skill is what is left for judgement.

## Steps

1. **Clean tree**, inside the worktree of the update. The command refuses a dirty one.
2. **Preview:** `pnpm platform module update <name> --dry-run` lists every file and what happens to
   it, and the new migrations. Read `CHANGELOG.md` of the entry between the two versions.
3. **Run it** without `--dry-run`. Exit 0: files, `.env` keys, registry, new migrations, contract,
   the module's tests and the lock are done — go to step 5.
4. **Exit 16 — files need a decision.** Nothing past the files has run and the lock still names the
   old version.
   - `conflito:` markers `<<<<<<< produto` … `>>>>>>> catálogo`. Keep the product's intent on top of
     the new code; an edit the catalog now covers is dropped.
   - `compare à mão:` the catalog adds a file where the product already has its own. Merge them by
     hand, or move the product's elsewhere.
   - Then the same command with `--continue`. An intent you cannot reconcile → stop and report the
     file and both sides, never guess.
5. **Notices it prints:** a rewritten custom SQL (already applied here, so it never re-runs: decide
   whether the product needs a migration of its own), a file kept because the product edited it, and
   the advisories the version covers — one ledger line each in `docs/advisories/APPLIED.md`.
6. **Gate:** `pnpm check`, `pnpm test`, and `pnpm test:int` when a migration was generated.
7. **Commit:** `chore(catalog): port <name> to <version>`; the contract regen in its own commit.

## When it refuses

- **Another module does not accept the version**, or a dependency is out of range → update that one
  first; the message names it.
- **The installed version was not found** (`catalog/<name>[-<variant>]@<version>` has no tag) → the
  merge has no base. `--base-ref <path to that version's catalog/>` supplies one; without it, stop
  and report `no-catalog-tag`.
- **Migrations failed** → the lock did not move: undo this update's files in git, fix, run again.
- **Contract or tests failed** → the version is already applied and in the lock: fix, then run the
  failing step.
