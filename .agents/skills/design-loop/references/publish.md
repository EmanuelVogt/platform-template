# Publish the Design System

Run at closeout of a UI run, after the final gate is green. Needs a UI kit; with none, skip.

## Steps

1. `pnpm design:build`. Output: `.design-system/project/` and `hashes.json` (sha256 per file).
2. Read the live artifact: Artifact tool, `action: "read"`, then `scope: "files"` for the live
   sha256 of every published path.
3. Changed set = every path whose sha256 in `hashes.json` differs from the live one, or is
   absent live. A path live but not in `hashes.json` is a removal: publish it as `null`.
   Compare against live, never against the last local build: an earlier run may never have
   published.
4. Publish only the changed set through `files`. Rules:
   - `.d.ts` files carry `contentType: "text/plain"`;
   - `design-system.json` is never sent whole after the first publish: `index.patch.json` holds
     the builder-owned keys; read the live index, merge the patch onto it (keep every other
     key), send the merged index LAST;
   - `lastChange.via` is `"ca-full-cycle <slug>"`.
5. First publish only: send the full `design-system.json` the builder wrote.
6. Record the DS URL in `docs/design/README.md` if it is not there yet.

## Failure

A publish that fails or cannot run (no Artifact tool, no network) is degraded mode: finish the
closeout, list in the QA script that the DS is stale and why, and leave `.design-system/` in
place. The next UI run publishes the accumulated difference, because step 3 compares with live.

## Never

Commit `.design-system/`; edit it by hand; publish a file the build did not write.
