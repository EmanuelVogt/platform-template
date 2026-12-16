#!/usr/bin/env node
// PreToolUse(Bash): blocks creating a branch or moving HEAD (`checkout|switch <ref>`) in the
// main checkout — the "worktree or main" rule (.agents/skills/dev-workflow/SKILL.md). The main directory is
// shared between agents: moving HEAD there changes the files underneath
// whoever is working on main in parallel. A new branch only inside a worktree
// (git worktree add). Harness tooling — not app code.
import { execFileSync } from "node:child_process"
import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { firstSegment, statements } from "./lib/shell-statements.mjs"

let data
try {
  data = JSON.parse(readFileSync(0, "utf8"))
} catch {
  process.exit(0)
}

const command = data.tool_input?.command
if (typeof command !== "string" || !/\bgit\b/.test(command)) process.exit(0)

// .git file = linked worktree (allowed); .git directory = main checkout
const dirKind = (dir) => {
  let current = path.resolve(dir)
  for (;;) {
    try {
      return statSync(path.join(current, ".git")).isFile()
        ? "worktree"
        : "main-checkout"
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return "outside-repo"
      current = parent
    }
  }
}

// `git branch` flags that list/delete/configure — they do not create a branch
const BRANCH_NON_CREATING = new Set([
  "-d",
  "-D",
  "--delete",
  "-l",
  "--list",
  "-a",
  "--all",
  "-r",
  "--remotes",
  "-v",
  "-vv",
  "--verbose",
  "--show-current",
  "--contains",
  "--no-contains",
  "--merged",
  "--no-merged",
  "--points-at",
  "--sort",
  "--format",
  "--column",
  "-u",
  "--set-upstream-to",
  "--unset-upstream",
  "--edit-description",
])

// `git branch` flags that create a branch from an existing one (`-m` renames: the new name is a branch)
const BRANCH_CREATING_FLAGS = new Set([
  "-c",
  "-C",
  "--copy",
  "-m",
  "-M",
  "--move",
])

const currentBranch = (dir) => {
  for (let current = path.resolve(dir); ; current = path.dirname(current)) {
    try {
      const head = readFileSync(path.join(current, ".git", "HEAD"), "utf8")
      return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1] ?? null
    } catch {
      if (path.dirname(current) === current) return null
    }
  }
}

// flags that turn `checkout|switch <ref>` into a path restore, not a HEAD move
const PATH_RESTORE = new Set(["-p", "--patch", "--ours", "--theirs"])

// `checkout|switch <ref>` where <ref> resolves to a commit (or to a remote-tracking branch that
// DWIM would turn into a new local one): HEAD moves. Flags that take no value (`-f`, `-q`,
// `--detach`, ...) do not hide it; `--` or a path-restore flag means files, not HEAD.
const movesHead = (rest, target) => {
  if (rest.includes("--") || rest.some((t) => PATH_RESTORE.has(t))) return false
  const [ref] = rest.filter((t) => !t.startsWith("-") || t === "-")
  if (!ref || ref === ".") return false
  if (ref === currentBranch(target)) return false
  const git = (...args) =>
    execFileSync("git", args, { cwd: target, stdio: "pipe" }).toString()
  try {
    git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`)
    return true
  } catch {
    try {
      return git("for-each-ref", "--format=%(refname)", "refs/remotes/")
        .split("\n")
        .some((name) => name.replace(/^refs\/remotes\/[^/]+\//, "") === ref)
    } catch {
      return false
    }
  }
}

const createsBranch = (tokens, gitIdx, cwd) => {
  let i = gitIdx + 1
  let dirOverride = null
  while (i < tokens.length && tokens[i].startsWith("-")) {
    if (tokens[i] === "-C") {
      dirOverride = tokens[i + 1] ?? null
      i += 2
    } else if (tokens[i] === "-c") {
      i += 2
    } else {
      i += 1
    }
  }
  const sub = tokens[i]
  const rest = tokens.slice(i + 1)
  let creates = false
  if (sub === "checkout") {
    creates = rest.some(
      (t) =>
        t === "--orphan" ||
        t === "-t" ||
        t === "--track" ||
        t.startsWith("--track=") ||
        /^-[a-zA-Z]*[bB]/.test(t)
    )
    creates ||= movesHead(
      rest,
      dirOverride ? path.resolve(cwd, dirOverride) : cwd
    )
  } else if (sub === "switch") {
    creates = rest.some(
      (t) =>
        t === "--create" ||
        t === "--force-create" ||
        t === "--orphan" ||
        t === "-t" ||
        t === "--track" ||
        t.startsWith("--track=") ||
        t.startsWith("--create=") ||
        t.startsWith("--force-create=") ||
        /^-[a-zA-Z]*[cC]/.test(t)
    )
    creates ||= movesHead(
      rest,
      dirOverride ? path.resolve(cwd, dirOverride) : cwd
    )
  } else if (sub === "stash") {
    creates = rest[0] === "branch"
  } else if (sub === "branch") {
    const hasNonCreating =
      !rest.some((t) => BRANCH_CREATING_FLAGS.has(t)) &&
      rest.some((t) => BRANCH_NON_CREATING.has(t.split("=")[0]))
    const hasPositional = rest.some((t) => !t.startsWith("-"))
    creates = !hasNonCreating && hasPositional
  }
  return { creates, dirOverride }
}

let cwd = data.cwd || process.cwd()
const violations = []

for (const statement of statements(command)) {
  const segment = firstSegment(statement)
  const tokens = segment.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) continue
  if (tokens[0] === "cd" && tokens[1]) {
    cwd = path.resolve(cwd, tokens[1].replace(/^["']|["']$/g, ""))
    continue
  }
  const gitIdx = tokens.findIndex((t) => t === "git" || t.endsWith("/git"))
  if (gitIdx === -1) continue
  if (tokens.includes("worktree")) continue
  const { creates, dirOverride } = createsBranch(tokens, gitIdx, cwd)
  if (!creates) continue
  const target = dirOverride ? path.resolve(cwd, dirOverride) : cwd
  if (dirKind(target) === "main-checkout") violations.push(segment.trim())
}

if (violations.length === 0) process.exit(0)

process.stderr.write(
  `Branch creation or switch blocked in the main checkout (.agents/skills/dev-workflow/SKILL.md):
  ${violations.join("\n  ")}

The main checkout is shared between agents: creating/switching a branch here
moves HEAD underneath whoever is working on main in parallel.
Two valid paths:
  • Small task → commit straight to the default branch, no branch at all.
  • Medium/large task → isolated worktree, and the branch is born there:
      git worktree add .worktrees/<slug> -b <branch> <default-branch>
    Always under .worktrees/ (that is the path in the versioned .gitignore) and always
    branching from the LOCAL default branch (develop in a product, main in the
    template): here the merge is local with no push, so origin lives commits behind.
    Work inside the worktree; when closing, merge locally into the default branch.
`
)
process.exit(2)
