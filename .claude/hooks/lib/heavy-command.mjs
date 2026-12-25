// Which Bash command would START a heavy run — the classification half of
// heavy-run-guard, shared with its tests. Heavy = a whole-suite runner: a test
// suite, typecheck, lint of a package, build, dev server, install, a `git push`
// (its pre-push gate) or a docker build. Light, never gated: `pnpm test:locks`, a
// `test*` script given a file, and any vitest/jest/eslint/prettier call that names
// a file. A runner given a file runs seconds, not minutes, and two of them coexist;
// gating them only serialised the workers of a wave behind each other (measured
// 2026-10-19 on the sibling harness this was ported from).
// Harness tooling — not app code.
import path from "node:path"
import { firstSegment, statements } from "./shell-statements.mjs"

// light when given a file, heavy without one
const RUNNERS = new Set(["vitest", "jest", "playwright", "eslint", "prettier"])
// a file argument never scopes these
const WHOLE_PROJECT = new Set(["tsc", "turbo", "next", "nest"])
const PNPM_HEAVY =
  /^(test(:\w+)?|typecheck|check(:\w+)?|lint(:\w+)?|build|contract(:check)?|format(:\w+)?|dev(:\w+)?|install|i|add|update|up)$/
const PNPM_LIGHT = /^test:locks$/
const PNPM_TEST = /^test(:\w+)?$/
const DOCKER = /^docker(-compose)?$/
// a file inside the repo: a directory, then a basename with a source extension;
// a bare file name or extension is not one
const FILE = /\/[^/\s]+\.[mc]?[jt]sx?$/
// options whose NEXT token is a value, never a test file: `--config x` names a
// whole suite, `--ext .ts`/`-t "x.ts"` would otherwise read as files
const VALUE_OPTS = new Set([
  "-c",
  "--config",
  "-t",
  "--testNamePattern",
  "--testPathPattern",
  "--testPathIgnorePatterns",
  "--rootDir",
  "--root",
  "-r",
  "--dir",
  "--project",
  "--projects",
  "--selectProjects",
  "-w",
  "--maxWorkers",
  "--minWorkers",
  "--workers",
  "-j",
  "--reporter",
  "--reporters",
  "-o",
  "--outputFile",
  "--output-file",
  "--output",
  "--coverageDirectory",
  "--coverage.reporter",
  "--changedSince",
  "--seed",
  "--shard",
  "--env",
  "--environment",
  "--testEnvironment",
  "--globalSetup",
  "--globalTeardown",
  "--setupFiles",
  "--setupFilesAfterEach",
  "--testRegex",
  "--testMatch",
  "--roots",
  "--modulePaths",
  "--filter",
  "--pool",
  "--testTimeout",
  "--hookTimeout",
  "--timeout",
  "--retries",
  "--repeat-each",
  "--ext",
  "--rule",
  "--rulesdir",
  "--parser",
  "--parser-options",
  "--ignore-path",
  "--ignore-pattern",
  "--format",
  "-f",
  "--max-warnings",
  "--cache-location",
  "--cache-strategy",
  "--plugin",
  "--log-level",
  "--stdin-filepath",
  "-g",
  "--grep",
  "--grep-invert",
])

// wrapper → its options whose NEXT token is a value
const WRAPPERS = new Map([
  ["sudo", ["-u", "-g"]],
  ["time", []],
  ["nice", ["-n"]],
  ["env", ["-u"]],
  ["nohup", []],
  ["caffeinate", ["-t", "-w"]],
  ["timeout", ["-k", "-s"]],
  ["gtimeout", ["-k", "-s"]],
])

// strips env prefixes, `rtk` (global proxy) and any chain of wrappers with
// their own options (`caffeinate -dims -t 300 npx jest`, `timeout 600 pnpm test`)
const head = (tokens) => {
  let i = 0
  const skipEnv = () => {
    while (i < tokens.length && /^[A-Z_][A-Z0-9_]*=/.test(tokens[i])) i++
  }
  skipEnv()
  if (tokens[i] === "rtk") i++
  while (WRAPPERS.has(path.basename(tokens[i] ?? ""))) {
    const wrapper = path.basename(tokens[i])
    const valueOpts = WRAPPERS.get(wrapper)
    i++
    while (i < tokens.length && tokens[i].startsWith("-"))
      i += valueOpts.includes(tokens[i]) ? 2 : 1
    if (/timeout$/.test(wrapper) && /^\d/.test(tokens[i] ?? "")) i++
    skipEnv()
  }
  return { cmd: path.basename(tokens[i] ?? ""), rest: tokens.slice(i + 1) }
}

// `pnpm [--filter x] [run|exec] <script> <args>`
const pnpmScript = (rest) => {
  let i = 0
  while (i < rest.length) {
    if (rest[i] === "--filter" || rest[i] === "-F" || rest[i] === "-C") i += 2
    else if (
      rest[i] === "run" ||
      rest[i] === "exec" ||
      rest[i] === "dlx" ||
      /^-/.test(rest[i])
    )
      i++
    else break
  }
  return { script: rest[i] ?? "", args: rest.slice(i + 1) }
}

// `git [-C dir] [-c k=v] push …` — the pre-push gate; `--no-verify` skips it
// (2026-10-16, sibling harness: two sessions pushing at once turned one gate red on
// lint errors that vanished on a clean rerun)
const isGatedPush = (rest) => {
  let i = 0
  while (i < rest.length) {
    if (rest[i] === "-C" || rest[i] === "-c") i += 2
    else if (/^-/.test(rest[i])) i++
    else break
  }
  return rest[i] === "push" && !rest.slice(i + 1).includes("--no-verify")
}

const namesFile = (args) => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === "--") continue
    if (arg.startsWith("-")) {
      if (!arg.includes("=") && VALUE_OPTS.has(arg)) i++
      continue
    }
    if (FILE.test(arg.replace(/^["']|["']$/g, ""))) return true
  }
  return false
}

const isRunner = (cmd) => RUNNERS.has(cmd) || WHOLE_PROJECT.has(cmd)
const heavyRunner = (cmd, args) => WHOLE_PROJECT.has(cmd) || !namesFile(args)

// the heavy statement this command would start, or '' — a compound command is
// classified by any of its statements, each by its first pipe segment —
// quoted text and heredoc bodies are never statements
export const heavyStatement = (line) => {
  for (const statement of statements(line)) {
    const tokens = firstSegment(statement).split(/\s+/).filter(Boolean)
    const { cmd, rest } = head(tokens)
    if (!cmd) continue
    if (cmd === "npx" || cmd === "pnpx") {
      const sub = path.basename(rest[0] ?? "")
      if (isRunner(sub) && heavyRunner(sub, rest.slice(1))) return statement
      continue
    }
    if (isRunner(cmd)) {
      if (heavyRunner(cmd, rest)) return statement
      continue
    }
    if (cmd === "pnpm" || cmd === "npm" || cmd === "yarn") {
      const { script, args } = pnpmScript(rest)
      if (isRunner(script)) {
        if (heavyRunner(script, args)) return statement
        continue
      }
      if (PNPM_LIGHT.test(script)) continue
      if (PNPM_TEST.test(script) && namesFile(args)) continue
      if (PNPM_HEAVY.test(script)) return statement
      continue
    }
    if (cmd === "git" && isGatedPush(rest)) return statement
    if (DOCKER.test(cmd) && /\b(build|up)\b/.test(rest.join(" ")))
      return statement
  }
  return ""
}
