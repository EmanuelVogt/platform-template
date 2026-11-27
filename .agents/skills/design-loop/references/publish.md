# Publish the Design System

Run at closeout of a UI run, after the final gate is green. Needs a UI kit; with none, skip.

## Steps

1. `pnpm design:build`. Output: `.design-system/project/` (the files to publish: `design-system.json`,
   `tokens.json`, `tokens.css`, `README.md`, `components/bundle.js`, `bundle.css`, `index.d.ts`,
   `lib/*.js`, and per component `components/<Comp>/preview.html` + `README.md`, plus
   `components/Cover/preview.html`) and, beside `project/`, `hashes.json` (sha256 per `project/`
   path) and `index.patch.json`, never published.
2. Read the live artifact: Artifact tool, `action: "read"`, then `scope: "files"` for the live
   sha256 of every published path. Writes go under `project/` only: published path =
   `project/<path>`, the keys of `hashes.json` with that prefix.
3. Changed set = every path whose sha256 in `hashes.json` differs from the live one, or is
   absent live. A live path under `project/components/` that `hashes.json` lacks is a removal:
   publish it as `null`. Never remove anything else: `api/`, `manifest.json` and any `tokens.css`
   the design page generated are the page's, and uploads are the people's.
   Compare against live, never against the last local build: an earlier run may never have
   published.
4. Publish only the changed set through `files`. Rules:
   - `.d.ts` files carry `contentType: "text/plain"`;
   - `design-system.json` is never sent whole after the first publish: `index.patch.json` holds
     the builder-owned keys (`title`, `namespace`, `libraries`, `lastChange`); read the live
     index right before, merge the patch onto it (keep every other key, `createdOnFiles` too),
     send the merged index LAST;
   - `lastChange` is `{by, at, via, note}`: `by` the person you work for (else "Claude"), `at`
     now, `via` `"ca-full-cycle <slug>"` (the builder writes `design:build`), `note` one line.
5. First publish only: send the full `design-system.json` the builder wrote.
6. Record the DS URL in `docs/design/README.md` if it is not there yet.

## Failure

A publish that fails or cannot run (no Artifact tool, no network) is degraded mode: finish the
closeout, list in the QA script that the DS is stale and why, and leave `.design-system/` in
place. The next UI run publishes the accumulated difference, because step 3 compares with live.

## Never

Commit `.design-system/`; edit it by hand; publish a file the build did not write.
