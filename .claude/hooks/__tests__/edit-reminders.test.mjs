// Behavioral test for edit-reminders.mjs — PreToolUse hook; a reminder is JSON
// additionalContext on stdout, silence is empty stdout. Harness tooling — not app code.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runHook } from "./run-hook.mjs"

const created = []
after(() => created.forEach((path) => rmSync(path, { force: true })))

let counter = 0
const sessionId = () => `rem-${process.pid}-${Date.now()}-${counter++}`

function edit(session, filePath, extra = {}) {
  const agentKey = extra.agent_id ?? "main"
  for (const key of [
    "backend-architecture",
    "comment-policy",
    "design-system",
  ]) {
    created.push(
      join(tmpdir(), `platform-reminder-${session}-${agentKey}-${key}`)
    )
  }
  const result = runHook("edit-reminders", {
    hook_event_name: "PreToolUse",
    session_id: session,
    tool_input: { file_path: filePath },
    ...extra,
  })
  assert.equal(result.code, 0, result.stderr)
  return result.stdout.trim()
    ? JSON.parse(result.stdout).hookSpecificOutput.additionalContext
    : null
}

test("an apps/api edit injects the backend and comment reminders", () => {
  const context = edit(
    sessionId(),
    "/repo/apps/api/src/modules/foo/api/foo.controller.ts"
  )
  assert.match(context, /backend-architecture/)
  assert.match(context, /comments default to ZERO/)
})

test("an apps/web edit injects the frontend reminder only", () => {
  const context = edit(sessionId(), "/repo/apps/web/src/widgets/a.tsx")
  assert.match(context, /frontend-architecture/)
  assert.doesNotMatch(context, /backend-architecture/)
})

test("a catalog api path gets the backend reminder", () => {
  assert.match(
    edit(sessionId(), "/repo/catalog/identity/single-tenant/api/api/x.ts"),
    /backend-architecture/
  )
  assert.match(
    edit(sessionId(), "/repo/catalog/notification/api/application/x.ts"),
    /backend-architecture/
  )
})

test("the second edit of the same session and agent is silent", () => {
  const session = sessionId()
  assert.ok(edit(session, "/repo/apps/api/src/a.ts"))
  assert.equal(edit(session, "/repo/apps/api/src/b.ts"), null)
})

test("a different agent in the same session gets the reminder again", () => {
  const session = sessionId()
  assert.ok(edit(session, "/repo/apps/api/src/a.ts"))
  assert.ok(edit(session, "/repo/apps/api/src/a.ts", { agent_id: "agent-x" }))
  assert.equal(
    edit(session, "/repo/apps/api/src/a.ts", { agent_id: "agent-x" }),
    null
  )
})

test("backslash paths are normalized", () => {
  assert.match(
    edit(sessionId(), "C:\\repo\\apps\\api\\src\\a.ts"),
    /backend-architecture/
  )
})
