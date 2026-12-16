import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { baseEnv, runHook } from "./run-hook.mjs"

let root
let worktree
const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.email=h@test", "-c", "user.name=h", ...args],
    { cwd, stdio: "ignore", env: baseEnv }
  )

before(() => {
  root = mkdtempSync(join(tmpdir(), "branch-only-"))
  git(root, "init", "-q", "-b", "main")
  writeFileSync(join(root, "a.txt"), "a")
  git(root, "add", "a.txt")
  git(root, "commit", "-q", "-m", "init")
  git(root, "tag", "v1.0.0")
  worktree = join(root, ".worktrees", "w")
  git(root, "worktree", "add", "-q", worktree, "-b", "feat/w")
})
after(() => rmSync(root, { recursive: true, force: true }))

const run = (command, cwd = root) =>
  runHook("branch-only-in-worktree", { tool_input: { command }, cwd }).code

test("creating a branch in the main checkout is blocked", () => {
  for (const command of [
    "git checkout -b x",
    "git switch -c x",
    "git branch x",
    `cd ${root} && git checkout -B x`,
    "git checkout -fb x",
    "git checkout --track origin/x",
    "git checkout -t origin/x",
    "git checkout --orphan x",
    "git switch --create x",
    "git switch --force-create x",
    "git switch --create=x",
    "git switch -fc x",
    "git switch -t origin/x",
    "git switch --track origin/x",
    "git stash branch x",
    "git branch -m old x",
    "git branch --copy old x",
    "git -C . checkout -b x",
  ])
    assert.equal(run(command), 2, command)
})

test("moving HEAD with checkout/switch <ref> in the main checkout is blocked", () => {
  for (const command of [
    "git checkout feat/w",
    "git switch feat/w",
    "git status && git checkout v1.0.0",
    "git checkout --detach feat/w",
    "git switch --detach v1.0.0",
    "git switch -d feat/w",
    "git checkout -f feat/w",
    "git checkout -q feat/w",
  ])
    assert.equal(run(command), 2, command)
})

test("restoring files, the current branch, flags and listings stay free", () => {
  for (const command of [
    "git checkout main",
    "git checkout -- a.txt",
    "git checkout .",
    "git checkout a.txt",
    "git checkout feat/w -- a.txt",
    "git branch --list",
    "git branch -d old",
    "git stash list",
    "git stash pop",
    "git checkout -p feat/w",
    "git checkout --ours a.txt",
    'echo "git checkout -b x"',
    "git log --oneline",
  ])
    assert.equal(run(command), 0, command)
})

test("a linked worktree may create and move branches", () => {
  assert.equal(run("git checkout -b y", worktree), 0)
  assert.equal(run("git switch main", worktree), 0)
})
