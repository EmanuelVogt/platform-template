#!/usr/bin/env node
// PreToolUse(Edit|Write|MultiEdit): handbooks under docs/, .agents/skills/ and CLAUDE.md /
// AGENTS.md are manuals — mechanism, commands, the one caveat that bites. Reasoning,
// rejected alternatives and history belong in the decision log (`.ca-plans/`) or a run's
// own design doc — never inline here.
// Two checks:
//   1. growth — the file may grow at most MAX_GROWTH lines net (resulting size minus the
//      current size); a new file may have at most MAX_NEW_FILE lines;
//   2. rationale prose in the text the write adds ("porque", "descartado", "optamos"…,
//      headings like "Why…", "Alternatives", "Context").
// Template files keep the `.md.jinja` suffix and count as handbooks too. Ledgers are
// exempt: docs/advisories/, docs/dev/template-changelog.md and docs/adr/ (except its
// README.md index) are records — an ADR exists to hold the decision, motive and alternatives.
// A longer text is the user's call: PLATFORM_DOCS_LEAN_OFF=1 for that session.
// Harness tooling — not app code.
import { existsSync, readFileSync } from "node:fs"

const MAX_GROWTH = 30
const MAX_NEW_FILE = 80

const DOC = String.raw`\.md(\.jinja)?`
const HANDBOOK = new RegExp(
  String.raw`(^|/)(docs/(?!advisories/|adr/(?!README\.md))[^\n]*${DOC}|\.agents/skills/[^\n]*${DOC}|(CLAUDE|AGENTS)${DOC})$`
)
const FROZEN = /(^|\/)(docs\/advisories\/|docs\/dev\/template-changelog\.md$)/

// JS \b is ASCII-only; Unicode lookarounds end a word correctly ("porquê", "história").
const RATIONALE_HEADING =
  /^\s{0,3}#{1,6}\s*(por\s*qu[eê]|o\s+que\s+foi\s+descartado|alternativas?|alternatives?|motiva[çc][ãa]o|motivation|contexto|context|hist[óo]rico|history|racional|rationale|why)(?![\p{L}\p{N}])/imu
const RATIONALE_PHRASE =
  /(?<![\p{L}\p{N}])(por\s*qu[eê]|porque|o\s+motivo|descartad[oa]s?|foi\s+decidido|optamos|decidimos|a\s+raz[ãa]o|justificativa)(?![\p{L}\p{N}])/iu

let data
try {
  data = JSON.parse(readFileSync(0, "utf8"))
} catch {
  process.exit(0)
}

if (process.env.PLATFORM_DOCS_LEAN_OFF === "1") process.exit(0)

const tool = data.tool_name ?? ""
const input = data.tool_input ?? {}

function block(message) {
  process.stderr.write(
    `${message}\nRule: .agents/skills/code-quality/SKILL.md § Documentation; hook .claude/hooks/docs-stay-lean.mjs. A longer text is the user's call — ask, or PLATFORM_DOCS_LEAN_OFF=1 for this session.\n`
  )
  process.exit(2)
}

const filePath = String(input.file_path ?? "")
if (FROZEN.test(filePath) || !HANDBOOK.test(filePath)) process.exit(0)

const countLines = (s) => (s === "" ? 0 : s.split("\n").length)
const prose = (s) =>
  s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[[^\]]*\]\([^)]*\)/g, " ")

const current = existsSync(filePath) ? readFileSync(filePath, "utf8") : null
let resulting = null
let newText = ""

if (tool === "Write") {
  resulting = String(input.content ?? "")
  newText = resulting
} else {
  const edits = tool === "MultiEdit" ? (input.edits ?? []) : [input]
  newText = edits.map((e) => String(e?.new_string ?? "")).join("\n")
  if (current !== null) {
    resulting = current
    for (const e of edits) {
      const oldS = String(e?.old_string ?? "")
      const newS = String(e?.new_string ?? "")
      if (oldS === "" || !resulting.includes(oldS)) continue
      resulting = e?.replace_all
        ? resulting.split(oldS).join(newS)
        : resulting.replace(oldS, () => newS)
    }
  }
}

if (current === null) {
  const lines = countLines(resulting ?? newText)
  if (lines > MAX_NEW_FILE) {
    block(
      `New handbook \`${filePath}\` has ${lines} lines (cap ${MAX_NEW_FILE}).\nA handbook is mechanism + commands + the caveat that bites. Cut, or move the reasoning to the decision log (\`.ca-plans/\`) and link it.`
    )
  }
} else if (resulting !== null) {
  const growth = countLines(resulting) - countLines(current)
  if (growth > MAX_GROWTH) {
    block(
      `${tool} grows \`${filePath}\` by ${growth} lines (cap ${MAX_GROWTH}).\nA handbook is mechanism + commands + the caveat that bites. Cut to the lines a reader needs to act; reasoning, history and rejected alternatives go to the decision log \`.ca-plans/\` (link it, don't restate it).`
    )
  }
}

const text = prose(newText)
const hit = (text.match(RATIONALE_HEADING) ?? text.match(RATIONALE_PHRASE))?.[0]
if (hit) {
  block(
    `Rationale prose in a handbook blocked — "${hit.trim()}" in \`${filePath}\`.\nHandbooks say what to do and how; the why, the rejected alternatives and the history live only in the decision log \`.ca-plans/\` or a run's own design doc. Link it and delete the explanation.`
  )
}

process.exit(0)
