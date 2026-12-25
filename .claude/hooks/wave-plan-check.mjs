#!/usr/bin/env node
// PostToolUse(Edit|Write|MultiEdit) on a ca-full-cycle run plan
// `.ca-plans/<slug>/plan*.md`: re-runs the two mechanical rules of the Wave/Cluster
// Cross-Check on every write — sibling clusters of one wave share no file, and an
// `Exclusive: yes` task is alone in its wave. Two clusters in the same wave are two
// workers in the same checkout at the same time: a shared path is a race.
// Tolerant parser: a missing Wave Plan or Touches field exits 0 — the check never
// blocks a plan being drafted. Violations go to stderr with exit 2 (the write already
// landed; the agent sees the lines and fixes the plan).
// Harness tooling — not app code.
import { readFileSync } from "node:fs"
import path from "node:path"

let data
try {
  data = JSON.parse(readFileSync(0, "utf8"))
} catch {
  process.exit(0)
}

const filePath = data.tool_input?.file_path
if (typeof filePath !== "string") process.exit(0)
const abs = path.resolve(data.cwd || process.cwd(), filePath)
const normalized = abs.split(path.sep).join("/")
if (!/(^|\/)\.ca-plans\/[^/]+\/plan[^/]*\.md$/.test(normalized)) process.exit(0)

let text
try {
  text = readFileSync(abs, "utf8")
} catch {
  process.exit(0)
}

const isPathLike = (s) =>
  !/\s/.test(s) && (s.includes("/") || /\w\.\w+$/.test(s))

// commas split entries only outside `{a,b}` brace sets
const splitCommas = (s) => {
  const out = []
  let depth = 0
  let current = ""
  for (const ch of s) {
    if (ch === "{") depth += 1
    if (ch === "}") depth = Math.max(0, depth - 1)
    if (ch === "," && depth === 0) {
      out.push(current)
      current = ""
    } else current += ch
  }
  out.push(current)
  return out
}

// Touches entries: backticked tokens when present, else bare comma/newline-
// separated tokens that look like paths ("tests included"-style prose dropped).
const parseEntries = (raw) => {
  const ticked = [...raw.matchAll(/`([^`]+)`/g)].map((m) => m[1])
  const source = ticked.length > 0 ? ticked : raw.split(/\n|\s\+\s/)
  return source
    .flatMap(splitCommas)
    .map((s) => s.trim())
    .filter((s) => s && isPathLike(s))
}

// `- **Touches**: a, b` · `**Touches:** a, b` · `Touches:` + bullets, also
// mid-line after `·`; the value runs to a blank line, a heading, the next
// bold field (a bold label, never the `**` of a glob) or the next plain
// `Label:` line — the prose of `Done when:` and `Tests:` names files the task
// does not own.
const fieldValue = (body, name) => {
  const re = new RegExp(`\\b${name}(?:\\*\\*)?:(?:\\*\\*)?\\s*(.*)$`, "m")
  const m = re.exec(body)
  if (!m) return null
  const lines = [m[1]]
  const rest = body
    .slice(m.index + m[0].length)
    .split("\n")
    .slice(1)
  for (const line of rest) {
    if (
      !line.trim() ||
      /^\s*#/.test(line) ||
      /^\s*(?:-\s*)?\*\*[A-Za-z]/.test(line) ||
      /^\s*(?:-\s*)?[A-Z][A-Za-z ]{1,20}:(?:\s|$)/.test(line)
    )
      break
    lines.push(line)
  }
  return lines.join("\n").split(/\s·\s|\*\*(?=[A-Za-z][\w ]*\*\*)/)[0]
}

const tasks = new Map()
const taskSections = text
  .split(/^(?=##\s|###\s+T\d+\b)/m)
  .filter((s) => /^###\s+T\d+\b/.test(s))
for (const section of taskSections) {
  const id = /^###\s+(T\d+)/.exec(section)[1]
  const touchesRaw = fieldValue(section, "Touches")
  const exclusiveRaw = fieldValue(section, "Exclusive")
  tasks.set(id, {
    touches: touchesRaw === null ? null : parseEntries(touchesRaw),
    exclusive: exclusiveRaw !== null && /^\s*yes\b/i.test(exclusiveRaw),
  })
}

const planMatch =
  /^##\s+Wave Plan\b[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text)
if (!planMatch) process.exit(0)

const clusters = []
for (const line of planMatch[1].split("\n")) {
  if (!/^\s*\|/.test(line)) continue
  const cells = line
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim())
  if (cells.length < 4) continue
  const wave = Number.parseInt(cells[0], 10)
  if (!Number.isFinite(wave)) continue
  const label = cells[1]
  const taskIds = cells[2].match(/T\d+/g) ?? []
  if (!label || taskIds.length === 0) continue
  const fallback = parseEntries(cells[3])
  const owned = new Map()
  for (const id of taskIds) {
    const touches = tasks.get(id)?.touches
    for (const file of touches ?? fallback) {
      if (!owned.has(file)) owned.set(file, touches ? id : label)
    }
  }
  clusters.push({ wave, label, taskIds, owned })
}
if (clusters.length === 0) process.exit(0)

// `a/b/**`, `a/b/*`, `a/b/` → prefix `a/b/`; a path under the prefix is shared
const normalize = (p) => p.replace(/\/\*\*?$/, "/").replace(/^\.\//, "")
const shares = (a, b) => {
  const x = normalize(a)
  const y = normalize(b)
  if (x === y) return true
  if (x.endsWith("/") && (y.startsWith(x) || `${y}/` === x)) return true
  if (y.endsWith("/") && (x.startsWith(y) || `${x}/` === y)) return true
  return false
}

const violations = []
const byWave = new Map()
for (const c of clusters) {
  if (!byWave.has(c.wave)) byWave.set(c.wave, [])
  byWave.get(c.wave).push(c)
}
for (const [wave, siblings] of [...byWave.entries()].sort(
  (a, b) => a[0] - b[0]
)) {
  for (let i = 0; i < siblings.length; i += 1) {
    for (let j = i + 1; j < siblings.length; j += 1) {
      const a = siblings[i]
      const b = siblings[j]
      const seen = new Set()
      for (const [fa, ta] of a.owned) {
        for (const [fb, tb] of b.owned) {
          if (!shares(fa, fb)) continue
          const shown = fa === fb ? `\`${fa}\`` : `\`${fa}\` ∩ \`${fb}\``
          if (seen.has(shown)) continue
          seen.add(shown)
          violations.push(
            `Wave ${wave}: ${a.label} and ${b.label} both touch ${shown} (${ta} ↔ ${tb}) — same wave = same checkout at the same time; move one to a later wave or split the file into a wiring task (ca-full-cycle plan.md § Cross-check).`
          )
        }
      }
    }
  }
  const waveTasks = siblings.flatMap((c) =>
    c.taskIds.map((id) => ({ id, label: c.label }))
  )
  for (const { id, label } of waveTasks) {
    if (!tasks.get(id)?.exclusive || waveTasks.length === 1) continue
    const others = waveTasks
      .filter((t) => t.id !== id)
      .map((t) => `${t.id} (${t.label})`)
      .join(", ")
    violations.push(
      `Wave ${wave}: ${id} (${label}) is \`Exclusive: yes\` but shares the wave with ${others} — an exclusive task is the only task in its wave (ca-full-cycle plan.md § Cross-check).`
    )
  }
}

if (violations.length === 0) process.exit(0)
process.stderr.write(`${violations.join("\n")}\n`)
process.exit(2)
