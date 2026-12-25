import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..")

// Só a abertura, a base e o fecho: uma linha `=======` sozinha também é título
// em Markdown, e um conflito sempre traz as outras.
const MARKER = "^(<{7}|[|]{7}|>{7})( |$)"

// Num pre-push de worktree o git exporta GIT_DIR: herdado, o `git add` da fixture
// escreveria no índice do repositório real.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
)

function conflictMarkers(cwd) {
  const { status, stdout, stderr } = spawnSync(
    "git",
    ["grep", "--no-color", "--no-column", "-nIE", MARKER],
    { cwd, env, encoding: "utf8" }
  )
  assert.ok(status === 0 || status === 1, stderr)
  return stdout.split("\n").filter(Boolean)
}

test("no tracked file carries a git conflict marker", () => {
  assert.deepEqual(conflictMarkers(REPO_ROOT), [])
})

test("the guard sees a real conflict and ignores code that names the markers", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "conflict-markers-"))
  const [ours, base, theirs] = ["<", "|", ">"].map((char) => char.repeat(7))
  try {
    writeFileSync(
      path.join(cwd, "table.md"),
      `| a |\n${ours} HEAD\n| b |\n${base} 1234567\n=======\n| c |\n${theirs} branch\n`
    )
    writeFileSync(
      path.join(cwd, "clean.md"),
      `const re = /^${ours} /\nTitle\n=======\n\nresolve \`${ours}\`\n`
    )
    execFileSync("git", ["init", "-q"], { cwd, env })
    execFileSync("git", ["add", "."], { cwd, env })

    assert.deepEqual(conflictMarkers(cwd), [
      `table.md:2:${ours} HEAD`,
      `table.md:4:${base} 1234567`,
      `table.md:7:${theirs} branch`,
    ])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
