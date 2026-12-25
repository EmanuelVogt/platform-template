import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { runHook } from "./run-hook.mjs"

let tree
before(() => {
  tree = mkdtempSync(join(tmpdir(), "qa-retro-"))
})
after(() => rmSync(tree, { recursive: true, force: true }))

const plan = (slug) => join(tree, ".ca-plans", slug, "plan.md")
const done = (slug) =>
  runHook("qa-retro-ledger", {
    tool_input: { file_path: plan(slug), new_string: "Status: Done" },
  })

function run(slug, review, lessons) {
  mkdirSync(join(tree, ".ca-plans", slug), { recursive: true })
  if (review) writeFileSync(join(tree, ".ca-plans", slug, "review.md"), review)
  if (lessons) writeFileSync(join(tree, ".ca-plans", "LESSONS.md"), lessons)
  return done(slug)
}

test("Done with no review.md emits context instead of passing silently", () => {
  const { code, stdout } = run("no-review")
  assert.equal(code, 0)
  const context = JSON.parse(stdout).hookSpecificOutput.additionalContext
  assert.match(context, /review\.md/)
})

test("an unmarked QA finding blocks Done", () => {
  const { code, stderr } = run("unmarked", "## QA Log\n- F1 · broken button\n")
  assert.equal(code, 2)
  assert.match(stderr, /without a retro marker/)
})

test("marked findings with a guarded lesson pass", () => {
  const { code } = run(
    "marked",
    "## QA Log\n- F1 · broken → L-01\n- F2 · taste → preference\n",
    "L-01 root cause. guard: spec x\n"
  )
  assert.equal(code, 0)
})

test("a marker without a guarded lesson blocks, other files never fire", () => {
  assert.equal(
    run("guardless", "## QA Log\n- F1 · broken → L-02\n", "L-02 no field\n")
      .code,
    2
  )
  assert.equal(
    runHook("qa-retro-ledger", {
      tool_input: { file_path: join(tree, "x.md"), new_string: "Status: Done" },
    }).code,
    0
  )
})

test("the bold `**Status:** Done` the plan template uses also fires", () => {
  mkdirSync(join(tree, ".ca-plans", "bold"), { recursive: true })
  writeFileSync(
    join(tree, ".ca-plans", "bold", "review.md"),
    "## QA Log\n- F1 · broken button\n"
  )
  const { code } = runHook("qa-retro-ledger", {
    tool_input: { file_path: plan("bold"), new_string: "**Status:** Done" },
  })
  assert.equal(code, 2)
})

test("the route field is accepted, and a broken-vs-AC finding cannot close as preference", () => {
  assert.equal(
    run(
      "routed",
      "## QA Log\n- F1 · round 1 · broken · route: broken-vs-AC · abc1234 · → L-03\n- F2 · round 1 · taste · route: preference · → preference\n",
      "L-03 root cause. guard: spec y\n"
    ).code,
    0
  )
  const { code, stderr } = run(
    "misrouted",
    "## QA Log\n- F1 · round 1 · broken · route: broken-vs-AC · abc1234 · → preference\n"
  )
  assert.equal(code, 2)
  assert.match(stderr, /closed as preference/)
})
