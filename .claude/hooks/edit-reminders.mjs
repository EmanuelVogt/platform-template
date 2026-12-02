#!/usr/bin/env node
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const STEP_BYTES = 2 * 1024 * 1024

const BACKEND_SCOPE =
  /\/apps\/api\/src\/|\/catalog\/[^/]+\/(?:api\/|[^/]+\/api\/)/

const REMINDERS = [
  {
    key: "backend-architecture",
    applies: (filePath) => BACKEND_SCOPE.test(filePath),
    text: "Editing the backend. .agents/skills/backend-architecture/SKILL.md: layers api -> application -> domain <- infrastructure; controller -> use case -> DTO. Use cases carry @UseCase + @Transactional|@ReadOnly|@NonTransactional(reason) + @Traced. Repositories return entities and take no tx. Events go through OutboxPublisher.publish inside @Transactional. throw DomainError (no Result/Either). RequestContext never in a signature. The backend-protocol hook requires the handbook loaded; the conformance specs run when you stop.",
  },
  {
    key: "design-system",
    applies: (filePath) => filePath.includes("/apps/web/"),
    text: "Editing apps/web. Follow .agents/skills/frontend-architecture/SKILL.md: FSD layer boundaries, no aggregating index barrels, Kubb-generated api-client output. If you have not read it in this session, read it before styling.",
  },
  {
    key: "comment-policy",
    applies: (filePath) =>
      /[.](ts|tsx|js|jsx|mjs|cjs)$/.test(filePath) &&
      !/([.]d[.]ts$|\/generated\/|\/node_modules\/|\/[.]claude\/|\/[.]agents\/)/.test(
        filePath
      ),
    text: "Editing code (api/web). .agents/skills/code-quality/SKILL.md: comments default to ZERO. Only 4 valid cases — an invariant the type does not capture / an external workaround with a reference / a domain constraint outside the adjacent code / a counterintuitive decision another dev would fix. Boy-scout: in the region you touched, delete pre-existing noise comments (above all AI-generated ones) and re-justify from scratch only what fits one of the 4 cases; scope = the region touched, not the whole file. Forbidden: narrating a step, paraphrasing a symbol, summarizing a block, banners, JSDoc that repeats the signature.",
  },
]

try {
  const input = JSON.parse(readFileSync(0, "utf8"))
  const rawPath = input.tool_input?.file_path ?? ""
  const sessionId = input.session_id
  if (!rawPath || !sessionId) process.exit(0)
  const filePath = String(rawPath).replaceAll("\\", "/")
  const agentKey =
    String(input.agent_id ?? "main").replace(/[^A-Za-z0-9_-]/g, "_") || "main"

  const transcriptPath = input.agent_transcript_path ?? input.transcript_path
  const transcriptSize =
    transcriptPath && existsSync(transcriptPath)
      ? statSync(transcriptPath).size
      : 0

  const due = REMINDERS.filter((reminder) => {
    if (!reminder.applies(filePath)) return false
    const stateFile = join(
      tmpdir(),
      `platform-reminder-${sessionId}-${agentKey}-${reminder.key}`
    )
    const lastInjectedAt = existsSync(stateFile)
      ? Number(readFileSync(stateFile, "utf8"))
      : NaN
    if (
      Number.isFinite(lastInjectedAt) &&
      transcriptSize - lastInjectedAt < STEP_BYTES
    ) {
      return false
    }
    writeFileSync(stateFile, String(transcriptSize))
    return true
  })

  if (due.length === 0) process.exit(0)

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: due.map((reminder) => reminder.text).join("\n\n"),
      },
    })
  )
} catch {
  // A context hook must never break the edit: any failure exits silently.
}
process.exit(0)
