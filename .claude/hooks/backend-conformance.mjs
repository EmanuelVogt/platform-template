#!/usr/bin/env node
// PostToolUse `track` · Stop/SubagentStop `verify`: an agent that edited a .ts file under
// the api source cannot end its turn while the api conformance specs fail. `track` marks
// the checkout root dirty per agent (main thread or subagent); `verify` runs the specs
// that exist in that root (a product loses one on its first `module add`) from apps/api,
// serialized per root. Only a real Vitest failure blocks, at most 3 times in a row per
// agent; a crash, a timeout or missing dependencies only warn. Green clears the root.
// Gap: catalog/*/api edits are not tracked — an entry has no cheap spec run (its specs need
// `pnpm catalog:test`, a staged workspace); `pnpm catalog:check` covers it at the gate.
// Test seam: PLATFORM_BACKEND_VERIFY_CMD, a JSON array replacing the vitest command.
// PLATFORM_BACKEND_PROTOCOL_OFF=1 or PLATFORM_BACKEND_VERIFY_OFF=1 disables it.
// Harness tooling — not app code.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"

const SPECS = [
  "apps/api/src/modules/module-boundaries.spec.ts",
  "apps/api/src/modules/template-kernel-only.spec.ts",
  "apps/api/src/openapi/authz-coverage.spec.ts",
  "apps/api/src/openapi/operation-id.spec.ts",
  "apps/api/src/openapi/transactional-coverage.spec.ts",
  "apps/api/src/db/schema-completeness.spec.ts",
  "apps/api/src/db/check-journal.spec.ts",
  "apps/api/src/shared/kernel/errors/error-namespace.spec.ts",
  "apps/api/src/shared/kernel/scheduling/maintenance-registry.spec.ts",
]
const SRC_MARK = "/apps/api/src/"
const API_PREFIX = "apps/api/"
const DEFAULT_CMD = ["pnpm", "exec", "vitest", "run", "--project", "api"]
const MAX_BLOCKS = 3
const RUN_TIMEOUT_MS = 90_000
const LOCK_STALE_MS = 5 * 60 * 1000
const LOCK_WAIT_MS = 60_000
const MAX_OFFENDER_LINES = 40

const safe = (value) => String(value).replace(/[^A-Za-z0-9_-]/g, "_")

const sleep = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

const acquireLock = (lockDir) => {
  const deadline = Date.now() + LOCK_WAIT_MS
  while (Date.now() < deadline) {
    try {
      mkdirSync(lockDir)
      return true
    } catch {
      try {
        if (Date.now() - statSync(lockDir).mtimeMs > LOCK_STALE_MS) {
          rmSync(lockDir, { recursive: true, force: true })
          continue
        }
      } catch {
        continue
      }
      sleep(1000)
    }
  }
  return false
}

const readState = (file) => {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"))
    return {
      roots: state.roots ?? {},
      files: state.files ?? {},
      blocks: Number(state.blocks) || 0,
    }
  } catch {
    return { roots: {}, files: {}, blocks: 0 }
  }
}

const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")

const REAL_FAILURE = /Test Files\s+\d+ failed|^\s*FAIL /m

const failingSpecs = (output) => [
  ...new Set(
    [
      ...output.matchAll(
        /^\s*(?:FAIL|×|✗)\s+(?:\|[^|]*\|\s*)?(\S+\.spec\.ts)/gm
      ),
    ].map((match) => match[1])
  ),
]

const offenderLines = (output) =>
  output
    .split("\n")
    .filter((line) =>
      /^\s*(FAIL |AssertionError|Error:|[+-]\s+\S|[+-]$)/.test(line)
    )
    .slice(0, MAX_OFFENDER_LINES)

const MODULES_MARK = "apps/api/src/modules/"

const attributable = (output, files) =>
  files.some((file) => {
    const needles = [file.slice(SRC_MARK.length - 1), file.split("/").pop()]
    if (file.startsWith(MODULES_MARK))
      needles.push(file.slice(MODULES_MARK.length))
    return needles.some((needle) => output.includes(needle))
  })

const verifyRoot = (root, logFile, files) => {
  const present = SPECS.filter((spec) => existsSync(join(root, spec)))
  if (present.length === 0) return { kind: "green" }
  const apiDir = join(root, "apps", "api")
  const hasDeps =
    existsSync(join(apiDir, "node_modules")) ||
    existsSync(join(root, "node_modules"))
  if (!hasDeps) return { kind: "nodeps" }

  let cmd = DEFAULT_CMD
  if (process.env.PLATFORM_BACKEND_VERIFY_CMD) {
    const parsed = JSON.parse(process.env.PLATFORM_BACKEND_VERIFY_CMD)
    if (Array.isArray(parsed) && parsed.length > 0) cmd = parsed.map(String)
  }
  const paths = present.map((spec) => spec.slice(API_PREFIX.length))

  const lockDir = join(
    tmpdir(),
    `platform-backend-verify-${createHash("sha1").update(root).digest("hex").slice(0, 12)}.lock`
  )
  const locked = acquireLock(lockDir)
  let run
  try {
    run = spawnSync(cmd[0], [...cmd.slice(1), ...paths], {
      cwd: apiDir,
      encoding: "utf8",
      timeout: RUN_TIMEOUT_MS,
      env: process.env,
    })
  } finally {
    if (locked) rmSync(lockDir, { recursive: true, force: true })
  }

  const output = stripAnsi(`${run.stdout ?? ""}\n${run.stderr ?? ""}`)
  writeFileSync(logFile, output)
  if (run.status === 0 && !run.error) return { kind: "green" }
  if (REAL_FAILURE.test(output)) {
    return {
      kind: "failed",
      mine: attributable(output, files),
      specs: failingSpecs(output),
      lines: offenderLines(output),
    }
  }
  return { kind: "crash", reason: run.error?.code ?? `exit ${run.status}` }
}

const main = () => {
  const mode = process.argv[2]
  const input = JSON.parse(readFileSync(0, "utf8"))
  if (
    process.env.PLATFORM_BACKEND_PROTOCOL_OFF === "1" ||
    process.env.PLATFORM_BACKEND_VERIFY_OFF === "1"
  )
    return
  const session = input.session_id
  if (typeof session !== "string" || !session) return
  const agentKey = safe(input.agent_id ?? "main") || "main"
  const stateFile = join(
    tmpdir(),
    `platform-backend-conformance-${safe(session)}-${agentKey}.json`
  )
  const logFile = join(
    tmpdir(),
    `platform-backend-verify-${safe(session)}-${agentKey}.log`
  )

  if (mode === "track") {
    const filePath = String(input.tool_input?.file_path ?? "").replaceAll(
      "\\",
      "/"
    )
    const at = filePath.indexOf(SRC_MARK)
    if (at <= 0 || !filePath.endsWith(".ts")) return
    const state = readState(stateFile)
    const root = filePath.slice(0, at)
    state.roots[root] = true
    state.files[root] = [
      ...new Set([...(state.files[root] ?? []), filePath.slice(at + 1)]),
    ]
    writeFileSync(stateFile, JSON.stringify(state))
    return
  }

  if (mode !== "verify") return
  const state = readState(stateFile)
  const roots = Object.keys(state.roots)
  if (roots.length === 0) return

  const blockParts = []
  const notes = []
  for (const root of roots) {
    const result = verifyRoot(root, logFile, state.files[root] ?? [])
    if (result.kind === "green") {
      delete state.roots[root]
    } else if (result.kind === "nodeps") {
      notes.push(
        `conformance not verified: dependencies not installed in ${root}`
      )
    } else if (result.kind === "crash") {
      notes.push(
        `conformance run did not complete in ${root} (${result.reason}); not blocking. Log: ${logFile}`
      )
    } else if (!result.mine) {
      notes.push(
        `backend conformance fails in ${root} (${result.specs.join(", ") || "see log"}) but the failure not attributable to your edits; not blocking. Log: ${logFile}`
      )
    } else if (state.blocks >= MAX_BLOCKS) {
      notes.push(
        `backend conformance still fails in ${root} after ${MAX_BLOCKS} attempts; not blocking again. Log: ${logFile}`
      )
    } else {
      blockParts.push(
        `${root}\nFailing specs: ${result.specs.join(", ") || "(see log)"}\n${result.lines.join("\n")}`
      )
    }
  }

  if (blockParts.length > 0) {
    state.blocks += 1
    writeFileSync(stateFile, JSON.stringify(state))
    const reason = `Backend conformance specs fail after your apps/api edits (block ${state.blocks}/${MAX_BLOCKS}).\n\n${blockParts.join("\n\n")}\n\nFull log: ${logFile}\n\nThese specs encode the backend-architecture layer table and Golden Rules (.agents/skills/backend-architecture/SKILL.md). Fix the offenders; an allowlist entry needs a reason per the spec's own mould.`
    process.stdout.write(JSON.stringify({ decision: "block", reason }))
    return
  }

  if (Object.keys(state.roots).length === 0) state.blocks = 0
  writeFileSync(stateFile, JSON.stringify(state))
  if (notes.length > 0)
    process.stdout.write(JSON.stringify({ systemMessage: notes.join("\n") }))
}

try {
  main()
} catch {
  // A gate hook must never break the turn on its own bug.
}
process.exit(0)
