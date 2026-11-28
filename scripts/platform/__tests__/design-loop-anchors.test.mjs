import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

// AC-14/15/16 — the design-loop skill, the ca-full-cycle hooks that point at it and the
// frontend-architecture rule are prose; these anchors are the phrases a later edit must
// not silently drop. Each check reads the file and fails naming the missing anchor.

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

const AC14 = {
  [`${LOOP}/SKILL.md`]: [
    "A run is a UI run when",
    "`<product> · <slug>`",
    "`.ca-plans/<slug>/design/`",
    "`docs/design/README.md`",
    "`pnpm design:build`",
    "skip the publish",
    "`UI/<Comp>`",
    "`Screens/<feature>/<Screen>`",
  ],
  [`${LOOP}/references/designer-payload.md`]: [
    "mid tier",
    "at most 1 kB",
    "One artboard per acceptance criterion",
    "Overlays are drawn static",
  ],
  [`${LOOP}/references/stories.md`]: [
    "default, loading, empty, error, disabled",
    "`asChild`",
    "`defaultOpen`",
  ],
  [`${LOOP}/references/publish.md`]: [
    '`action: "read"`',
    'scope: "files"',
    "sha256",
    "`null`",
    '`contentType: "text/plain"`',
    "`index.patch.json`",
    "LAST",
    '"ca-full-cycle <slug>"',
    "degraded mode",
    "`project/components/`",
    "`components/<Comp>/preview.html`",
    "`components/Cover/preview.html`",
    "`createdOnFiles`",
    "`{by, at, via, note}`",
  ],
  [`${LOOP}/references/react-rules.md`]: [
    "React 18.3.1",
    "`use`, `useActionState`, `useOptimistic`, `useFormStatus`",
    "`forwardRef`",
  ],
}

const AC15 = {
  [`${FLOW}/research.md`]: ["`design-loop`", "`Design: <canvas link>`"],
  [`${FLOW}/plan.md`]: [
    "`Design ref:",
    "`Stories:",
    "artboard parity",
    "`Done when`",
  ],
  [`${FLOW}/review.md`]: [
    "`Screens/<feature>/<Screen>`",
    "canvas link",
    "`pnpm design:build`",
    "references/publish.md",
  ],
  [`${FLOW}/cards/worker.md`]: ["`design-loop`", "`Stories:`", "done-criteria"],
  [`${FLOW}/cards/wave-verifier.md`]: ["coverage guard", "artboard"],
  [`${FLOW}/cards/reviewer.md`]: ["coverage guard", "artboard parity"],
}

const AC16 = {
  [`${SKILLS}/frontend-architecture/SKILL.md`]: [
    "Every `shared/ui` component and every page has a sibling `*.stories.tsx`",
    "| Story for a `shared/ui` component or a page",
  ],
}

const AC26 = {
  [`${LOOP}/references/stories.md`]: ["carries a `play`", "Interactions panel"],
  "docs/dev/storybook.md": ["carries a `play`", "Interactions panel"],
}

for (const [label, table] of [
  ["AC-14 design-loop skill", AC14],
  ["AC-15 ca-full-cycle hooks", AC15],
  ["AC-16 frontend-architecture", AC16],
  ["AC-26 play interactions", AC26],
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

test("AC-14: skill files stay within 80 lines and name no scripts/design path", () => {
  for (const rel of Object.keys(AC14)) {
    assert.ok(lineCount(rel) <= 80, `${rel} has ${lineCount(rel)} lines`)
    assert.ok(
      !read(rel).includes("scripts/design"),
      `${rel} cites scripts/design`
    )
  }
})

test("AC-15: a UI hook is UI-conditional and at most 6 lines", () => {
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

test("AC-14: the router links design-loop and the Storybook doc", () => {
  const router = read("AGENTS.md.jinja")
  assert.ok(router.includes("(.agents/skills/design-loop/SKILL.md)"))
  assert.ok(router.includes("(docs/dev/storybook.md)"))
})

test("a removed anchor is detected", () => {
  const text = read(`${LOOP}/references/publish.md`)
  const stripped = text.replaceAll("`index.patch.json`", "")
  assert.deepEqual(missingAnchors(stripped, ["`index.patch.json`"]), [
    "`index.patch.json`",
  ])
  assert.deepEqual(missingAnchors(text, ["`index.patch.json`"]), [])
})
