// Behavioral test for backend-conformance.mjs — spawns the hook as Claude Code does
// (JSON on stdin; a block is a JSON decision on stdout, exit 0). The vitest command is
// replaced through PLATFORM_BACKEND_VERIFY_CMD by a fake script. Harness tooling — not app code.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runHook } from "./run-hook.mjs"

const cleanup = []
after(() =>
  cleanup.forEach((path) => rmSync(path, { recursive: true, force: true }))
)

let counter = 0
const sessionId = () => `conf-${process.pid}-${Date.now()}-${counter++}`

const FAKE = `
const fs = require("node:fs")
fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }))
const mode = process.env.FAKE_MODE
if (mode === "fail") {
  console.log(" FAIL  src/modules/module-boundaries.spec.ts > boundaries")
  console.log("AssertionError: layer violation in foo.ts")
  console.log("+ offender-line-one")
  console.log(" Test Files  1 failed | 1 passed (2)")
  process.exit(1)
}
if (mode === "fail-other") {
  console.log(" FAIL  src/openapi/operation-id.spec.ts > ids")
  console.log("AssertionError: sibling.controller.ts has no operationId")
  console.log(" Test Files  1 failed | 1 passed (2)")
  process.exit(1)
}
if (mode === "crash") {
  console.error("spawn pnpm ENOENT")
  process.exit(127)
}
process.exit(0)
`

const SPEC_PATHS = [
  "apps/api/src/modules/module-boundaries.spec.ts",
  "apps/api/src/openapi/operation-id.spec.ts",
  "apps/api/src/db/check-journal.spec.ts",
]

function fixture({ nodeModules = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "platform-conf-fixture-"))
  cleanup.push(root)
  for (const spec of SPEC_PATHS) {
    mkdirSync(join(root, spec, ".."), { recursive: true })
    writeFileSync(join(root, spec), "export {}\n")
  }
  if (nodeModules)
    mkdirSync(join(root, "apps", "api", "node_modules"), { recursive: true })
  const script = join(root, "fake.cjs")
  writeFileSync(script, FAKE)
  const log = join(root, "fake.log.json")
  return {
    root,
    log,
    env: (mode, extra = {}) => ({
      PLATFORM_BACKEND_VERIFY_CMD: JSON.stringify(["node", script]),
      FAKE_MODE: mode,
      FAKE_LOG: log,
      PLATFORM_BACKEND_PROTOCOL_OFF: "",
      PLATFORM_BACKEND_VERIFY_OFF: "",
      ...extra,
    }),
  }
}

const track = (session, file, extra = {}) =>
  runHook(
    "backend-conformance",
    {
      hook_event_name: "PostToolUse",
      session_id: session,
      tool_input: { file_path: file },
      ...extra,
    },
    { args: ["track"] }
  )

const verify = (session, env, extra = {}) =>
  runHook(
    "backend-conformance",
    { hook_event_name: "Stop", session_id: session, ...extra },
    { args: ["verify"], env }
  )

const parse = (result) =>
  result.stdout.trim() ? JSON.parse(result.stdout) : null

test("verify is silent when nothing was tracked", () => {
  const fx = fixture()
  const result = verify(sessionId(), fx.env("fail"))
  assert.equal(result.code, 0)
  assert.equal(result.stdout.trim(), "")
})

test("tracked edit + passing specs is silent and clears the state", () => {
  const fx = fixture()
  const session = sessionId()
  track(
    session,
    join(fx.root, "apps/api/src/modules/foo/api/foo.controller.ts")
  )
  const first = verify(session, fx.env("pass"))
  assert.equal(first.stdout.trim(), "")
  rmSync(fx.log, { force: true })
  const second = verify(session, fx.env("fail"))
  assert.equal(second.stdout.trim(), "")
  assert.throws(() => readFileSync(fx.log), "no second run once cleared")
})

test("a real failure blocks with offender lines and the log path", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/modules/foo/domain/foo.ts"))
  const out = parse(verify(session, fx.env("fail")))
  assert.equal(out.decision, "block")
  assert.match(out.reason, /module-boundaries\.spec\.ts/)
  assert.match(out.reason, /AssertionError: layer violation/)
  assert.match(out.reason, /offender-line-one/)
  assert.match(out.reason, /Golden Rules/)
  const logPath = /Full log: (\S+)/.exec(out.reason)[1]
  assert.match(readFileSync(logPath, "utf8"), /Test Files  1 failed/)
  rmSync(logPath, { force: true })
})

test("a failure naming one of the agent's files blocks by relative path", () => {
  const fx = fixture()
  const session = sessionId()
  track(
    session,
    join(fx.root, "apps/api/src/modules/foo/api/sibling.controller.ts")
  )
  const out = parse(verify(session, fx.env("fail-other")))
  assert.equal(out.decision, "block")
})

test("a failure not naming any of the agent's files warns without blocking", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/modules/foo/domain/mine.ts"))
  const out = parse(verify(session, fx.env("fail-other")))
  assert.equal(out.decision, undefined)
  assert.match(out.systemMessage, /operation-id\.spec\.ts/)
  assert.match(out.systemMessage, /not attributable to your edits/)
})

test("the 4th consecutive failure does not block", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/shared/foo.ts"))
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.equal(parse(verify(session, fx.env("fail"))).decision, "block")
  }
  const fourth = parse(verify(session, fx.env("fail")))
  assert.equal(fourth.decision, undefined)
  assert.match(fourth.systemMessage, /still fails/)
})

test("a crash does not block", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/shared/foo.ts"))
  const out = parse(verify(session, fx.env("crash")))
  assert.equal(out.decision, undefined)
  assert.match(out.systemMessage, /did not complete/)
})

test("missing node_modules warns without blocking", () => {
  const fx = fixture({ nodeModules: false })
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/shared/foo.ts"))
  const out = parse(verify(session, fx.env("fail")))
  assert.equal(out.decision, undefined)
  assert.match(out.systemMessage, /dependencies not installed/)
})

test("edits outside apps/api/src and non-ts files are not tracked", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, join(fx.root, "apps/web/src/a.ts"))
  track(session, join(fx.root, "apps/api/src/readme.md"))
  track(session, join(fx.root, "apps/api/package.json"))
  assert.equal(verify(session, fx.env("fail")).stdout.trim(), "")
})

test("a backslash path is tracked", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, `${fx.root}/apps\\api\\src\\foo.ts`)
  assert.equal(parse(verify(session, fx.env("fail"))).decision, "block")
})

test("agent state is isolated from the main thread", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/shared/foo.ts"), {
    agent_id: "agent-a",
  })
  assert.equal(verify(session, fx.env("fail")).stdout.trim(), "")
  assert.equal(
    parse(verify(session, fx.env("fail"), { agent_id: "agent-a" })).decision,
    "block"
  )
})

test("the command gets only existing specs, relative to apps/api, cwd apps/api", () => {
  const fx = fixture()
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/shared/foo.ts"))
  verify(session, fx.env("pass"))
  const seen = JSON.parse(readFileSync(fx.log, "utf8"))
  assert.deepEqual(
    seen.argv,
    SPEC_PATHS.map((spec) => spec.slice("apps/api/".length))
  )
  // macOS: tmpdir() is /var/…, a symlink to /private/var/…, and the child reports the real path.
  assert.equal(seen.cwd, realpathSync(join(fx.root, "apps", "api")))
})

test("no existing spec means nothing to verify", () => {
  const fx = fixture()
  for (const spec of SPEC_PATHS) rmSync(join(fx.root, spec))
  const session = sessionId()
  track(session, join(fx.root, "apps/api/src/shared/foo.ts"))
  assert.equal(verify(session, fx.env("fail")).stdout.trim(), "")
})

test("escape hatches exit silently", () => {
  for (const flag of [
    "PLATFORM_BACKEND_PROTOCOL_OFF",
    "PLATFORM_BACKEND_VERIFY_OFF",
  ]) {
    const fx = fixture()
    const session = sessionId()
    track(session, join(fx.root, "apps/api/src/shared/foo.ts"))
    const result = verify(session, fx.env("fail", { [flag]: "1" }))
    assert.equal(result.code, 0)
    assert.equal(result.stdout.trim(), "")
  }
})
