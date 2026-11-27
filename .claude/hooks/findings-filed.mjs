#!/usr/bin/env node
// Stop: re-opens the turn ONCE, as hook feedback (never a hook error), when the final
// reply leaves a problem or an improvement for later — "fora do escopo", "pré-existente",
// "fica para depois", "out of scope", "follow-up"… — and the reply carries no issue
// reference (`#<n>`, an `/issues/<n>` URL). The rule (creating-issues § Mode C,
// platform-feedback): a bug or improvement confirmed outside the task is filed on the
// agent's own, no approval, and the reply cites the issue — a mention is not a tracker.
// A regex cannot tell a confirmed finding from the task itself, so the nudge asks for
// one line: the filed `#<n>`, or why it is not a finding. Sentences naming the user's own
// ledger (a run's Out of Scope / Deferred Ideas / Assumptions, research.md, context.md)
// are exempt — those are parked on purpose and offered at closeout. Fenced code, inline
// code and quoted spans are stripped before matching; a question is never flagged.
// Loop guards: `stop_hook_active`, plus one nudge per prompt_id (state in tmpdir).
// PLATFORM_FINDINGS_OFF=1 in the environment disables it. Harness tooling — not app code.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"

const B = "(?<![\\p{L}\\p{N}])"
const E = "(?![\\p{L}\\p{N}])"
const word = (source) => new RegExp(`${B}(?:${source})${E}`, "iu")

const DEFERRAL = [
  word("fora d[oe] escopo"),
  word("pr[ée]-?existentes?"),
  word("n[ãa]o relacionad[oa]s?|sem rela[çc][ãa]o com"),
  word(
    "(fica|ficou|deixo|deixei|deixamos|ficam) (para|pra) (depois|outr[oa] (momento|hora|vez|tarefa|rodada)|o futuro)"
  ),
  word(
    "(vale|valeria|merece|mereceria) (a pena )?(abrir|registrar|corrigir|ajustar|revisar|tratar|olhar) (depois|separadamente|em outr[oa])"
  ),
  word(
    "(em|numa|num) (uma |um )?(tarefa|issue|pr|mudan[çc]a|rodada|frente) (separad[oa]|[àa] parte|futur[oa])"
  ),
  word("(melhoria|corre[çc][ãa]o|ajuste) futur[oa]"),
  word("d[íi]vida t[ée]cnica"),
  word(
    "out of scope|out-of-scope|pre-?existing|unrelated (bug|issue|problem|failure)"
  ),
  word("follow-?ups?|tech(nical)? debt"),
  word(
    "(worth|should be) (fixing|fixed|filing|addressing|looking at|revisiting)( later| separately)?"
  ),
  word("(a )?separate (issue|pr|task|change|ticket)"),
]

const LEDGER = [
  /\b(Out of Scope|Deferred Ideas|Assumptions)\b/,
  /\b(research|context)\.md\b/,
]

const FILED = [/(?<![\p{L}\p{N}&])#\d+\b/u, /\/issues\/\d+/]

const stripQuotedSpans = (s) =>
  s
    .replace(/`[^`]*`/g, " ")
    .replace(/«[^»]*»/g, " ")
    .replace(/“[^”]*”/g, " ")
    .replace(/"[^"\n]*"/g, " ")

export const findUnfiledFindings = (text) => {
  const body = String(text ?? "").replace(/```[\s\S]*?```/g, " ")
  if (FILED.some((re) => re.test(body))) return []
  const sentences = body
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const hits = []
  for (const sentence of sentences) {
    if (sentence.endsWith("?")) continue
    if (LEDGER.some((re) => re.test(sentence))) continue
    const bare = stripQuotedSpans(sentence)
    if (!DEFERRAL.some((re) => re.test(bare))) continue
    hits.push(sentence.replace(/\s+/g, " ").slice(0, 180))
  }
  return hits
}

const main = () => {
  let input
  try {
    input = JSON.parse(readFileSync(0, "utf8"))
  } catch {
    return
  }
  if (process.env.PLATFORM_FINDINGS_OFF === "1") return
  if (input.stop_hook_active === true) return
  const text = input.last_assistant_message
  if (typeof text !== "string" || !text.trim()) return

  const hits = findUnfiledFindings(text)
  if (hits.length === 0) return

  const key = String(
    input.prompt_id ??
      createHash("sha1").update(hits.join("\n")).digest("hex").slice(0, 16)
  )
  const stateFile = join(
    tmpdir(),
    `platform-findings-filed-${String(input.session_id ?? "nosession")}`
  )
  try {
    if (existsSync(stateFile) && readFileSync(stateFile, "utf8") === key) return
    writeFileSync(stateFile, key)
  } catch {
    return
  }

  const quoted = hits
    .slice(0, 3)
    .map((h) => `  • «${h}»`)
    .join("\n")
  const context = `Findings check (findings-filed hook): the reply you just finished leaves a problem or an improvement for later, with no issue number:
${quoted}
If it is a bug or improvement you confirmed outside the task, file it NOW, no approval — product code: creating-issues § Mode C (duplicate check, \`agent-found\` label); platform code (kernel, harness, platform docs, CI, a catalog entry): \`pnpm platform feedback <draft> --submit\` (platform-feedback skill). Then append ONE line in the user's language: \`#<n> — <title>\` with the URL. If it is not a finding — it is the task itself, it was fixed this turn, the user parked it, or it is unconfirmed — append ONE line saying which. Do not restate the reply. Rule: a finding is filed, not mentioned (hook .claude/hooks/findings-filed.mjs).`

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: "Stop", additionalContext: context },
    })
  )
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main()
  process.exit(0)
}
