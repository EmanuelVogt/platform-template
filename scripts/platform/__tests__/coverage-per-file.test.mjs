import assert from "node:assert/strict"
import { test } from "node:test"

import { checkPerFile, DEFAULT_FLOOR } from "../../coverage-per-file.mjs"

const full = { statements: 100, branches: 100, functions: 100, lines: 100 }
const entryOf = (values) =>
  Object.fromEntries(
    Object.entries({ ...full, ...values }).map(([key, pct]) => [key, { pct }])
  )

test("a healthy file passes, and `total` is not a file", () => {
  const summary = { total: entryOf({ lines: 1 }), "/r/src/a.ts": entryOf({}) }
  assert.deepEqual(checkPerFile(summary, { root: "/r", allowlist: [] }), [])
})

test("one file under the floor fails even when the aggregate is fine", () => {
  const summary = {
    total: entryOf({}),
    "/r/src/a.ts": entryOf({}),
    "/r/src/b.ts": entryOf({ lines: DEFAULT_FLOOR.lines - 1 }),
  }
  const failures = checkPerFile(summary, { root: "/r", allowlist: [] })
  assert.equal(failures.length, 1)
  assert.match(failures[0], /^src\/b\.ts: lines/)
})

test("an allowlisted file uses its own floor and still fails below it", () => {
  const allowlist = [
    {
      file: "src/b.ts",
      reason: "legacy",
      floor: { ...DEFAULT_FLOOR, lines: 40 },
    },
  ]
  const at = (lines) => ({ "/r/src/b.ts": entryOf({ lines }) })
  assert.deepEqual(checkPerFile(at(41), { root: "/r", allowlist }), [])
  const failures = checkPerFile(at(39), { root: "/r", allowlist })
  assert.equal(failures.length, 1)
  assert.match(failures[0], /allowlisted: legacy/)
})

test('"Unknown" percentages (nothing to measure) are skipped', () => {
  const summary = { "/r/src/a.ts": entryOf({ branches: "Unknown" }) }
  assert.deepEqual(checkPerFile(summary, { root: "/r", allowlist: [] }), [])
})
