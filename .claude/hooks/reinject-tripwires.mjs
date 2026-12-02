#!/usr/bin/env node
// UserPromptSubmit: in a long session, re-reads CLAUDE.md's standing rules from disk and
// re-injects them with a two-line context note, once per token bucket (real context size
// from the transcript's last usage, not the file size). The note only informs: /compact and
// /clear are the user's commands. Key state on the session id. Harness tooling — not app code.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readContextTokens } from "./lib/transcript-context.mjs"

const FIRST_ALERT = 120_000
const STEP = 60_000

try {
  const input = JSON.parse(readFileSync(0, "utf8"))
  const transcriptPath = input.transcript_path
  const sessionId = input.session_id
  if (!transcriptPath || !sessionId || !existsSync(transcriptPath))
    process.exit(0)

  const tokens = readContextTokens(transcriptPath)
  if (tokens < FIRST_ALERT) process.exit(0)

  const bucket = Math.floor((tokens - FIRST_ALERT) / STEP)
  const stateFile = join(tmpdir(), `platform-tripwires-${sessionId}`)
  const last = existsSync(stateFile)
    ? Number(readFileSync(stateFile, "utf8"))
    : Number.NaN
  if (Number.isFinite(last) && bucket <= last) process.exit(0)
  writeFileSync(stateFile, String(bucket))

  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
  const claudeMd = readFileSync(join(projectDir, "CLAUDE.md"), "utf8")
  const standingRules = claudeMd
    .match(/## Two standing rules\n([\s\S]*?)(?:\n## |$)/)?.[1]
    ?.trim()
  if (!standingRules) process.exit(0)

  const context = [
    `Long session (~${Math.round(tokens / 1000)}k tokens): the standing rules from CLAUDE.md, re-read from disk.`,
    standingRules,
    "Finish the step in progress, keep the plan and handoff on disk, and tell the user once that a /compact or /clear would be cheaper; in doubt about a rule, reopen the area handbook before editing.",
  ].join("\n\n")

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: context.slice(0, 9000),
      },
    })
  )
} catch {
  // A context hook must never break the prompt: any failure exits silently.
}
process.exit(0)
