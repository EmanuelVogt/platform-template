import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { runHook } from "./run-hook.mjs"

let tree
before(() => {
  tree = mkdtempSync(join(tmpdir(), "proposal-retired-"))
})
after(() => rmSync(tree, { recursive: true, force: true }))

const done = (slug, plan = "plan.md") =>
  runHook("proposal-retired", {
    tool_input: {
      file_path: join(tree, ".ca-plans", slug, plan),
      new_string: "**Status:** Done",
    },
  })

function run(slug, { stories = [], png = false, segments } = {}, plan) {
  const design = join(tree, ".ca-plans", slug, "design")
  mkdirSync(design, { recursive: true })
  for (const name of stories) writeFileSync(join(design, name), "")
  if (png) writeFileSync(join(design, "AC-01.png"), "")
  if (segments)
    writeFileSync(
      join(tree, ".ca-plans", slug, "research.md"),
      `# Brief\n\n## Segments\n\n${segments}\n`
    )
  return done(slug, plan)
}

test("Done with the proposal still on disk is blocked and names the file", () => {
  const { code, stderr } = run("live", { stories: ["proposal.stories.tsx"] })
  assert.equal(code, 2)
  assert.match(stderr, /proposal\.stories\.tsx/)
})

test("Done passes once only the AC snapshots remain", () => {
  assert.equal(run("retired", { png: true }).code, 0)
})

test("a non-UI run with no design folder passes", () => {
  assert.equal(done("no-design").code, 0)
})

test("a segment close with a later segment open keeps the proposal", () => {
  const segments = "plan-01 · AC-01..02 · Done\nplan-02 · AC-03..05 · Planned"
  const { code } = run(
    "seg-mid",
    { stories: ["proposal.stories.tsx"], segments },
    "plan-01.md"
  )
  assert.equal(code, 0)
})

test("the last segment's Done is run-level and blocks", () => {
  const segments = "plan-01 · AC-01..02 · Done\nplan-02 · AC-03..05 · Review"
  const { code } = run(
    "seg-last",
    { stories: ["proposal.stories.tsx"], segments },
    "plan-02.md"
  )
  assert.equal(code, 2)
})

test("writes that do not set Done, or other files, never fire", () => {
  run("other", { stories: ["proposal.stories.tsx"] })
  const plan = join(tree, ".ca-plans", "other", "plan.md")
  assert.equal(
    runHook("proposal-retired", {
      tool_input: { file_path: plan, new_string: "Status: QA" },
    }).code,
    0
  )
  assert.equal(
    runHook("proposal-retired", {
      tool_input: {
        file_path: join(tree, ".ca-plans", "other", "review.md"),
        new_string: "Status: Done",
      },
    }).code,
    0
  )
})

test("PLATFORM_PROPOSAL_OFF=1 bypasses the block", () => {
  run("off", { stories: ["proposal.stories.tsx"] })
  const { code } = runHook(
    "proposal-retired",
    {
      tool_input: {
        file_path: join(tree, ".ca-plans", "off", "plan.md"),
        new_string: "Status: Done",
      },
    },
    { env: { PLATFORM_PROPOSAL_OFF: "1" } }
  )
  assert.equal(code, 0)
})
