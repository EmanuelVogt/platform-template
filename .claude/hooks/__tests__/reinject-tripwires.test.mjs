import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { runHook, uniqueSessionId } from "./run-hook.mjs"

let dir
before(() => {
  dir = mkdtempSync(join(tmpdir(), "tripwires-"))
  writeFileSync(
    join(dir, "CLAUDE.md"),
    "# x\n\n## Two standing rules\n\nRule one.\n\n## Other\n"
  )
})
after(() => rmSync(dir, { recursive: true, force: true }))

const transcript = (name, tokens) => {
  const file = join(dir, name)
  writeFileSync(
    file,
    `${JSON.stringify({ type: "assistant", message: { usage: { input_tokens: tokens } } })}\n`
  )
  return file
}
const run = (session_id, transcript_path) =>
  runHook(
    "reinject-tripwires",
    { session_id, transcript_path },
    { env: { CLAUDE_PROJECT_DIR: dir } }
  )

test("below the first bucket nothing is injected", () => {
  assert.equal(run(uniqueSessionId("rt"), transcript("a", 50_000)).stdout, "")
})

test("one injection per token bucket, carrying the standing rules", () => {
  const sid = uniqueSessionId("rt")
  const first = run(sid, transcript("b", 130_000))
  assert.match(
    JSON.parse(first.stdout).hookSpecificOutput.additionalContext,
    /Rule one\./
  )
  assert.equal(run(sid, transcript("b", 150_000)).stdout, "")
  assert.notEqual(run(sid, transcript("b", 200_000)).stdout, "")
  rmSync(join(tmpdir(), `platform-tripwires-${sid}`), { force: true })
})
