import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runHook } from "./run-hook.mjs"

let dir
before(() => {
  dir = mkdtempSync(join(tmpdir(), "product-hooks-"))
})
after(() => rmSync(dir, { recursive: true, force: true }))

const put = (event, name, body) => {
  mkdirSync(join(dir, ".claude", "product-hooks", event), { recursive: true })
  writeFileSync(join(dir, ".claude", "product-hooks", event, name), body)
}
const run = (event, input = { tool_name: "Bash" }) =>
  runHook("product-hooks", input, {
    env: { CLAUDE_PROJECT_DIR: dir },
    args: [event],
  })

test("silent and free when the product has no hooks for the event", () => {
  const result = run("PreToolUse")
  assert.deepEqual([result.code, result.stdout, result.stderr], [0, "", ""])
})

test("runs every script with the payload, in name order, forwarding stdout", () => {
  put("PostToolUse", "b.mjs", 'console.log("b")\n')
  put(
    "PostToolUse",
    "a.mjs",
    'import { readFileSync } from "node:fs"\nconsole.log("a:" + JSON.parse(readFileSync(0, "utf8")).tool_name)\n'
  )
  const result = run("PostToolUse", { tool_name: "Edit" })
  assert.equal(result.code, 0)
  assert.equal(result.stdout, "a:Edit\nb\n")
})

test("the first script that exits 2 blocks with its stderr and stops the rest", () => {
  put("Stop", "a.mjs", 'console.error("no")\nprocess.exit(2)\n')
  put("Stop", "b.mjs", 'console.log("never")\n')
  const result = run("Stop")
  assert.equal(result.code, 2)
  assert.match(result.stderr, /no/)
  assert.doesNotMatch(result.stdout, /never/)
})

test("a crashing script is reported and skipped, not blocking", () => {
  put("SessionStart", "a.mjs", "process.exit(1)\n")
  put("SessionStart", "b.mjs", 'console.log("ran")\n')
  const result = run("SessionStart")
  assert.equal(result.code, 0)
  assert.match(result.stderr, /SessionStart\/a\.mjs failed/)
  assert.equal(result.stdout, "ran\n")
})
