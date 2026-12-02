import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { runHook } from "./run-hook.mjs"

let dir
before(() => {
  dir = mkdtempSync(join(tmpdir(), "huge-reads-"))
  mkdirSync(join(dir, "src"))
  mkdirSync(join(dir, ".agents", "skills"), { recursive: true })
  writeFileSync(join(dir, "src", "big.json"), "x".repeat(150_000))
  writeFileSync(join(dir, "src", "small.ts"), "x")
  writeFileSync(join(dir, ".agents", "skills", "SKILL.md"), "x".repeat(150_000))
})
after(() => rmSync(dir, { recursive: true, force: true }))

const read = (file_path, extra = {}) =>
  runHook("no-huge-reads", {
    tool_name: "Read",
    cwd: dir,
    tool_input: { file_path, ...extra },
  }).code
const bash = (command) =>
  runHook("no-huge-reads", {
    tool_name: "Bash",
    cwd: dir,
    tool_input: { command },
  }).code

test("a whole Read of a big source file is blocked, a range or a small file is not", () => {
  assert.equal(read("src/big.json"), 2)
  assert.equal(read("src/big.json", { offset: 10, limit: 100 }), 0)
  assert.equal(read("src/small.ts"), 0)
})

test("harness files are readable whole", () => {
  assert.equal(read(".agents/skills/SKILL.md"), 0)
  assert.equal(bash("cat .agents/skills/SKILL.md"), 0)
})

test("cat of a big file is blocked, a piped slice is not", () => {
  assert.equal(bash("cat src/big.json"), 2)
  assert.equal(bash("cat src/big.json | head -20"), 0)
  assert.equal(bash("ls src && cat src/small.ts"), 0)
})
