import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

// AC-08/09/10/11 — the design-loop skill, the ca-full-cycle hooks that point at it, the
// frontend-architecture rule, the router and the Storybook doc are prose; these anchors are the
// phrases a later edit must not silently drop. Each check reads the file and fails naming the
// missing anchor. The sweep proves the removed design builder is named by no shipped file.

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const SKILLS = ".agents/skills"
const FLOW = `${SKILLS}/ca-full-cycle/references`
const LOOP = `${SKILLS}/design-loop`

const read = (rel) => readFileSync(path.join(REPO_ROOT, rel), "utf8")
const lineCount = (rel) => read(rel).split("\n").length

// Prose wraps; anchors are compared on whitespace-collapsed text.
const flat = (text) => text.replace(/\s+/g, " ")

export const missingAnchors = (text, anchors) =>
  anchors.filter((anchor) => !flat(text).includes(flat(anchor)))

const AC08 = {
  [`${LOOP}/SKILL.md`]: [
    "A run is a UI run when",
    "Non-UI runs never read this skill.",
    "`docs/design/README.md`",
    "`docs/design/catalog.md`",
    "`pnpm design:catalog`",
    "**Inventory.**",
    "reused, modified or new",
    "`.ca-plans/<slug>/design/proposal.stories.tsx`",
    "`Layouts/` shell",
    "`.ca-plans/<slug>/design/AC-<nn>.png`",
    "(degraded, never blocking)",
    "`Design: .ca-plans/<slug>/design/proposal.stories.tsx`",
    "`Label: <Run label>`",
    "`Design ref: .ca-plans/<slug>/design/proposal.stories.tsx#AC-<nn>`",
    "`Screens/<slice>/<Page>`",
    "`platform/no-raw-ui`",
    "`pnpm design:proposals`",
    "## Foundation run",
    '`@source "../../../../.ca-plans"`',
  ],
  [`${LOOP}/references/proposal.md`]: [
    "`Proposals/<Run label>/AC-<nn> · <screen> · <state>`",
    "`Draft<Name>`",
    '"Atual | Proposto"',
    "`Layouts/` shell",
    "| reused |",
    "| modified |",
    "| new |",
    "## Snapshot",
    "No browser tool: links only",
  ],
  [`${LOOP}/references/stories.md`]: [
    "default, loading, empty, error, disabled",
    "`asChild`",
    "`defaultOpen`",
    "carries a `play`",
    "Interactions panel",
    "`Screens/<slice folder>/<ExportedComponent>`",
    "`docs/design/catalog.md`",
  ],
  [`${LOOP}/references/component-docs.md`]: [
    "sibling plain `.md`",
    "**When to use.**",
    "**When not to use.**",
    "**Variants and states.**",
    "**Content and a11y.**",
    "**Do / don't.**",
    "## Brand book",
    "`docs/design/patterns/*.md`",
  ],
}

const AC09 = {
  [`${FLOW}/research.md`]: [
    "`design-loop`",
    "`Design: .ca-plans/<slug>/design/proposal.stories.tsx`",
    "`Label: <Run label>`",
    "(reused / modified / new)",
    "snapshot one PNG per story",
    "show the PNGs at the gate",
  ],
  [`${FLOW}/plan.md`]: [
    "`Design ref: .ca-plans/<slug>/design/proposal.stories.tsx#AC-<nn>`",
    "`Stories: <ids>`",
    "`Done when`",
    "proposal parity",
  ],
  [`${FLOW}/review.md`]: [
    "the QA script lists each `Screens/<slice>/<Page>` story",
  ],
  [`${FLOW}/cards/worker.md`]: [
    "`design-loop`",
    "`Design ref:`",
    "`.ca-plans/<slug>/design/proposal.stories.tsx`",
    "`Stories:`",
    "done-criteria",
  ],
  [`${FLOW}/cards/wave-verifier.md`]: [
    "coverage guard",
    "a proposal story with no matching AC",
  ],
  [`${FLOW}/cards/reviewer.md`]: [
    "coverage guard",
    "proposal parity",
    "compare each `Screens/` story with the approved",
    "`.ca-plans/<slug>/design/AC-<nn>.png`",
  ],
}

const AC11 = {
  [`${SKILLS}/frontend-architecture/SKILL.md`]: [
    "every `widgets/<slice>/ui` component and every page has a sibling `*.stories.tsx`",
    "also has a sibling `.md`",
    "lint rule `platform/no-raw-ui`",
  ],
  "AGENTS.md.jinja": [
    "(.agents/skills/design-loop/SKILL.md)",
    "(docs/dev/storybook.md)",
    "UI — brand book and component docs, stories, Storybook proposals",
  ],
  "docs/design/README.md.jinja": [
    "It is the brand book",
    "## Concept",
    "## Logos",
    "## Color and type",
    "## Voice",
    "## Layout and density",
    "## Golden rules",
    "`Design System/Overview`",
    "`pnpm design:catalog`",
  ],
  "docs/dev/storybook.md": [
    "## Menu",
    "## Docs model",
    "## Proposals",
    "`pnpm design:catalog`",
    "`pnpm design:proposals`",
    "`Proposals/<Run label>/AC-<nn> · <screen> · <state>`",
    '`@source "../../../../.ca-plans";`',
    "carries a `play`",
    "Interactions panel",
  ],
}

for (const [label, table] of [
  ["AC-08 design-loop skill", AC08],
  ["AC-09 ca-full-cycle hooks", AC09],
  ["AC-11 frontend-architecture, router, brand book, Storybook doc", AC11],
]) {
  test(`${label}: every anchor is present`, () => {
    for (const [rel, anchors] of Object.entries(table)) {
      assert.ok(existsSync(path.join(REPO_ROOT, rel)), `${rel} is missing`)
      assert.deepEqual(
        missingAnchors(read(rel), anchors),
        [],
        `${rel} lost an anchor`
      )
    }
  })
}

test("AC-11: the brand book carries no Design System URL line", () => {
  assert.doesNotMatch(read("docs/design/README.md.jinja"), /Design System URL/)
})

const LOOP_FILES = Object.keys(AC08)

test("AC-08: skill files stay within 80 lines", () => {
  for (const rel of LOOP_FILES) {
    assert.ok(lineCount(rel) <= 80, `${rel} has ${lineCount(rel)} lines`)
  }
})

const FORBIDDEN = [
  /artifact/i,
  /publish/i,
  /\.design-system/,
  /design:build/,
  /scripts\/design/,
  /canvas/i,
]

test("AC-08: design-loop files never mention the Artifact tool, publish, .design-system or design:build", () => {
  for (const rel of LOOP_FILES) {
    for (const pattern of FORBIDDEN) {
      assert.ok(!pattern.test(read(rel)), `${rel} matches ${pattern}`)
    }
  }
})

test("AC-08: publish.md, react-rules.md and designer-payload.md are gone", () => {
  for (const name of ["publish", "react-rules", "designer-payload"]) {
    assert.ok(
      !existsSync(path.join(REPO_ROOT, `${LOOP}/references/${name}.md`)),
      `${name}.md still exists`
    )
  }
})

test("AC-09: closeout and the hooks carry no DS publish or canvas", () => {
  for (const rel of Object.keys(AC09)) {
    const text = read(rel)
    for (const pattern of [/design:build/, /\.design-system/, /canvas link/]) {
      assert.ok(!pattern.test(text), `${rel} matches ${pattern}`)
    }
  }
})

test("AC-09: a UI hook is UI-conditional and at most 6 lines", () => {
  const hooks = {
    [`${FLOW}/research.md`]: "**UI brief hook.**",
    [`${FLOW}/plan.md`]: "**UI hook.**",
  }
  for (const [rel, marker] of Object.entries(hooks)) {
    const text = read(rel)
    const start = text.indexOf(marker)
    assert.notEqual(start, -1, `${rel} lost its hook`)
    const block = text.slice(start).split("\n\n")[0]
    assert.ok(block.split("\n").length <= 6, `${rel} hook exceeds 6 lines`)
    assert.match(block, /Non-UI|no UI/, `${rel} hook is not UI-conditional`)
  }
})

// AC-10 — sweep over what a product receives: git-tracked files minus copier `_exclude`.

const copierExcludes = () => {
  const lines = read("copier.yml").split("\n")
  const start = lines.findIndex((line) => line.startsWith("_exclude:"))
  const patterns = []
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break
    const match = /^\s+-\s+(.+?)\s*$/.exec(line)
    if (match) patterns.push(match[1].replace(/^["']|["']$/g, ""))
  }
  return patterns
}

// Only the pattern shapes copier.yml uses: `/anchored`, `*.ext`, `~*`, and bare names or
// paths that match the whole path or any leading directory chain / any segment.
export const isExcluded = (file, patterns) =>
  patterns.some((pattern) => {
    if (pattern.startsWith("/")) {
      const anchored = pattern.slice(1)
      return file === anchored || file.startsWith(`${anchored}/`)
    }
    if (pattern.includes("*")) {
      const regex = new RegExp(
        `^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`
      )
      return file.split("/").some((segment) => regex.test(segment))
    }
    if (pattern.includes("/")) {
      return file === pattern || file.startsWith(`${pattern}/`)
    }
    return file.split("/").includes(pattern)
  })

const SWEEP_EXEMPT = new Set(["docs/dev/template-changelog.md", ".gitignore"])
const REMOVED = [
  "scripts/design",
  "design:build",
  "references/publish.md",
  "react-rules.md",
  ".design-system",
]

test("AC-10: no shipped file names the removed design builder or its guides", () => {
  const excludes = copierExcludes()
  assert.ok(excludes.includes("/catalog"), "copier _exclude was not parsed")
  const tracked = execFileSync("git", ["ls-files", "-z"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean)
  const shipped = tracked.filter(
    (file) =>
      existsSync(path.join(REPO_ROOT, file)) &&
      statSync(path.join(REPO_ROOT, file)).isFile() &&
      !SWEEP_EXEMPT.has(file) &&
      !isExcluded(file, excludes)
  )
  assert.ok(shipped.length > 100, "the sweep saw too few files")
  const hits = []
  for (const file of shipped) {
    const buffer = readFileSync(path.join(REPO_ROOT, file))
    if (buffer.includes(0)) continue
    const text = buffer.toString("utf8")
    for (const needle of REMOVED) {
      if (text.includes(needle)) hits.push(`${file}: ${needle}`)
    }
  }
  assert.deepEqual(hits, [])
})

test("AC-10: the sweep honors copier _exclude", () => {
  const excludes = copierExcludes()
  assert.ok(isExcluded("catalog/foo/module.json", excludes))
  assert.ok(isExcluded("docs/platform/catalog.md", excludes))
  assert.ok(isExcluded("scripts/platform/__tests__/x.test.mjs", excludes))
  assert.ok(!isExcluded("docs/dev/storybook.md", excludes))
  assert.ok(!isExcluded("docs/catalog/x.md", excludes))
})

test("a removed anchor is detected", () => {
  const text = read(`${LOOP}/references/proposal.md`)
  const stripped = text.replaceAll("`Draft<Name>`", "")
  assert.deepEqual(missingAnchors(stripped, ["`Draft<Name>`"]), [
    "`Draft<Name>`",
  ])
  assert.deepEqual(missingAnchors(text, ["`Draft<Name>`"]), [])
})
