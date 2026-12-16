#!/usr/bin/env node
// Extension point for a product's own hooks, so `.claude/settings.json` (platform-owned,
// rewritten by `copier update`) never has to be edited. `settings.json` registers this
// dispatcher once per event; it runs every `*.mjs` in `.claude/product-hooks/<Event>/` (sorted
// by name) with the same stdin, env and cwd, and speaks for them: the first script that
// exits 2 blocks (its stderr is forwarded, the rest do not run); a script that fails any
// other way is reported on stderr and skipped; stdout of the others is forwarded in order.
// There is no matcher — a script reads `tool_name` from the payload and exits 0 if it does
// not care. Silent and instant when the directory does not exist. Usage: product-hooks.mjs
// <Event> (PreToolUse, PostToolUse, SessionStart, ...). Harness tooling — not app code.
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"

const event = process.argv[2]
if (!event || !/^[A-Za-z]+$/.test(event)) process.exit(0)

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
const dir = path.join(projectDir, ".claude", "product-hooks", event)
if (!existsSync(dir)) process.exit(0)

const scripts = readdirSync(dir)
  .filter((name) => name.endsWith(".mjs"))
  .sort()
if (scripts.length === 0) process.exit(0)

let input = ""
try {
  input = readFileSync(0, "utf8")
} catch {
  // no payload: the scripts see an empty stdin
}

for (const name of scripts) {
  const result = spawnSync(process.execPath, [path.join(dir, name)], {
    input,
    env: process.env,
    encoding: "utf8",
    timeout: 60_000,
  })
  if (result.status === 2) {
    process.stderr.write(result.stderr)
    process.exit(2)
  }
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.status !== 0)
    process.stderr.write(
      `product hook ${event}/${name} failed (${result.status ?? result.signal ?? "no exit"}); skipped\n${result.stderr ?? ""}`
    )
}
