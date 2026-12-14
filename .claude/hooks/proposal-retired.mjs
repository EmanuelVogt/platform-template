#!/usr/bin/env node
// PreToolUse(Edit|Write|MultiEdit): a finished UI run retires its Storybook
// proposal. Blocks a write that sets the run-level `Status: Done` in a plan
// file under a run's directory in the ca-plans tree while
// `<run>/design/*.stories.tsx` still exists. Run-level: `plan.md`, or the last
// open segment of a segmented run (research.md § Segments lists
// `plan-NN · ... · Done`; the other segments must already be Done). Contract:
// the ca-full-cycle skill's review reference, § 4 Closeout; the design-loop
// skill's proposal reference. Escape hatch: PLATFORM_PROPOSAL_OFF=1.
// Harness tooling — not app code.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"

let data
try {
  data = JSON.parse(readFileSync(0, "utf8"))
} catch {
  process.exit(0)
}

if (process.env.PLATFORM_PROPOSAL_OFF === "1") process.exit(0)

const filePath = data.tool_input?.file_path ?? ""
if (!/(^|\/)[.]ca-plans\/[^/]+\/plan[^/]*[.]md$/.test(filePath)) process.exit(0)

const texts = []
if (typeof data.tool_input?.content === "string")
  texts.push(data.tool_input.content)
if (typeof data.tool_input?.new_string === "string")
  texts.push(data.tool_input.new_string)
for (const edit of data.tool_input?.edits ?? []) {
  if (typeof edit?.new_string === "string") texts.push(edit.new_string)
}
if (!texts.some((text) => /Status:(?:\*\*)?\s*Done\b/.test(text)))
  process.exit(0)

const runDir = dirname(filePath)
const segment = basename(filePath, ".md")

const researchPath = join(runDir, "research.md")
const segmentLines = existsSync(researchPath)
  ? (readFileSync(researchPath, "utf8")
      .split(/^## Segments\b[^\n]*$/m)[1]
      ?.split(/^## /m)[0]
      .split("\n")
      .filter((line) => /\bplan(?:-\d+)?\b\s*·/.test(line)) ?? [])
  : []
const otherSegmentOpen = segmentLines.some(
  (line) => !line.includes(segment) && !/·\s*Done\s*$/.test(line.trim())
)
if (otherSegmentOpen) process.exit(0)

const designDir = join(runDir, "design")
const proposals = existsSync(designDir)
  ? readdirSync(designDir).filter((name) => name.endsWith(".stories.tsx"))
  : []
if (proposals.length === 0) process.exit(0)

process.stderr.write(
  `\`Status: Done\` blocked — the run's Storybook proposal is still on disk.
Remove ${proposals.map((name) => join(designDir, name)).join(", ")} (and any helper module only they import) in the closeout commit; the AC-<nn>.png snapshots stay. After Done the truth is the Screens/ stories (ca-full-cycle review.md § 4, design-loop proposal.md). Debugging: PLATFORM_PROPOSAL_OFF=1.
`
)
process.exit(2)
