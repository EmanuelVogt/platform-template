// Behavioral test for findings-filed.mjs — spawns the hook exactly as Claude Code's
// Stop event does (JSON on stdin; a nudge is a JSON additionalContext on stdout, a pass
// is empty stdout, exit 0 either way). Harness tooling — not app code.
import { test } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { cleanupSessionState, runHook as spawnHook } from "./run-hook.mjs"

const sessions = []

function runHook(message, extra = {}, env = {}) {
  const sessionId = extra.session_id ?? randomUUID()
  sessions.push(sessionId)
  const result = spawnHook(
    "findings-filed",
    {
      hook_event_name: "Stop",
      session_id: sessionId,
      prompt_id: randomUUID(),
      last_assistant_message: message,
      ...extra,
    },
    { env: { PLATFORM_FINDINGS_OFF: "", ...env } }
  )
  assert.equal(result.code, 0, result.stderr)
  const out = result.stdout.trim()
  return out ? JSON.parse(out).hookSpecificOutput.additionalContext : null
}

test.after(() => sessions.forEach(cleanupSessionState))

const UNFILED = `Fix do checkout entregue, gate verde.
Notei que o retry do webhook duplica o evento quando o handler lança — fora do escopo desta tarefa, vale corrigir depois.`

test("nudges when a reply parks a finding without an issue number", () => {
  const context = runHook(UNFILED)
  assert.ok(context, "expected a nudge")
  assert.match(context, /retry do webhook duplica/)
  assert.match(context, /creating-issues § Mode C/)
  assert.match(context, /platform feedback <draft> --submit/)
  assert.match(context, /findings-filed\.mjs/)
})

test("nudges on the English shapes too", () => {
  assert.ok(
    runHook("Shipped. The flaky seed in the auth spec is pre-existing.")
  )
  assert.ok(runHook("Done; the lint rule gap is worth fixing separately."))
})

test("stays silent when the reply cites the filed issue", () => {
  assert.equal(
    runHook(`${UNFILED}\nAbri #128 — retry do webhook duplica evento.`),
    null
  )
  assert.equal(
    runHook(
      "Pré-existente, registrado em https://github.com/acme/demo/issues/42."
    ),
    null
  )
})

test("stays silent on a sentence naming the user's own ledger", () => {
  assert.equal(
    runHook(
      "Exportação em CSV ficou fora do escopo — está em Out of Scope do research.md."
    ),
    null
  )
})

test("stays silent on a plain report and on a question", () => {
  assert.equal(
    runHook("Fix entregue: o total agora soma o frete. Gate verde."),
    null
  )
  assert.equal(runHook("Isso está fora do escopo desta tarefa?"), null)
})

test("ignores markers inside fenced code, inline code and quoted spans", () => {
  assert.equal(
    runHook("O hook procura frases como «fora do escopo» e `follow-up`."),
    null
  )
  assert.equal(runHook("```\n// out of scope\n```\nPronto."), null)
})

test("nudges once per prompt and never while a stop hook is active", () => {
  const session_id = randomUUID()
  const prompt_id = randomUUID()
  assert.ok(runHook(UNFILED, { session_id, prompt_id }))
  assert.equal(runHook(UNFILED, { session_id, prompt_id }), null)
  assert.equal(runHook(UNFILED, { stop_hook_active: true }), null)
})

test("PLATFORM_FINDINGS_OFF=1 disables it", () => {
  assert.equal(runHook(UNFILED, {}, { PLATFORM_FINDINGS_OFF: "1" }), null)
})
