import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { detectCommand } from "../lib/commands/advisory.mjs"
import { stripComments } from "../lib/strip-comments.mjs"

const DETECT = "grep -q 'birth_date' src/spec.ts; test $? -ne 0"

async function verdict(source, detect = DETECT) {
  const cwd = mkdtempSync(path.join(tmpdir(), "advisory-detect-comments-"))
  const dir = path.join(cwd, "docs", "advisories")
  mkdirSync(dir, { recursive: true })
  mkdirSync(path.join(cwd, "src"), { recursive: true })
  writeFileSync(path.join(cwd, "src/spec.ts"), source)
  writeFileSync(
    path.join(dir, "ADV-20260901-01.md"),
    [
      "---",
      'id: "ADV-20260901-01"',
      'kind: "bug"',
      'module: "alpha"',
      'affects: ">=1.0.0 <2.0.0"',
      'severity: "low"',
      `detect: "${detect}"`,
      'fix: "resumo"',
      'parity: "x.parity.spec.ts"',
      "---",
      "Corpo.",
      "",
    ].join("\n")
  )
  const out = []
  const original = process.stdout.write
  process.stdout.write = (chunk) => (out.push(String(chunk)), true)
  try {
    await detectCommand({ id: "ADV-20260901-01", cwd })
  } finally {
    process.stdout.write = original
  }
  return out.join("")
}

test("token only in line and block comments: not affected", async () => {
  const source = "// birth_date\n/* birth_date\n birth_date */\nconst a = 1\n"
  assert.match(await verdict(source), /não afetado/)
})

test("token in code: affected, even next to a comment or a url string", async () => {
  for (const source of [
    "const birth_date = 1\n",
    "const a = 'birth_date' // note\n",
    "const u = 'https://x'; const birth_date = 1\n",
  ]) {
    const out = await verdict(source)
    assert.match(out, /afetado/, source)
    assert.doesNotMatch(out, /não afetado/, source)
  }
})

test("rg detect is comment-aware too", async () => {
  const detect = "rg -q 'birth_date' src/spec.ts"
  assert.match(await verdict("// birth_date\n", detect), /afetado/)
  assert.doesNotMatch(await verdict("// birth_date\n", detect), /não afetado/)
})

test("stripComments keeps line count, length and string contents", () => {
  const src = "a // x\nb /* y\nz */ c\nconst s = '// keep'\n"
  const out = stripComments(src)
  assert.equal(out.length, src.length)
  assert.equal(out.split("\n").length, src.split("\n").length)
  assert.match(out, /const s = '\/\/ keep'/)
  assert.doesNotMatch(out, /[xyz]/)
})
