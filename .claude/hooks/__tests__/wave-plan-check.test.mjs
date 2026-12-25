import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import assert from "node:assert/strict"
import { runHook } from "./run-hook.mjs"

const plan = (wave2Touches) => `# Tasks

### T1 — repository
- **Touches**: \`apps/api/src/modules/order/infrastructure/repositories/order.repository.ts\`

### T2 — service
- **Touches**: \`${wave2Touches}\`

### T3 — screen
- **Touches**: \`apps/web/src/features/order/ui/order-list.tsx\`

## Wave Plan

| Wave | Cluster | Tasks | Touches |
| --- | --- | --- | --- |
| 1 | C1 | T1 | repository |
| 1 | C2 | T2 | service |
| 2 | C3 | T3 | screen |
`

const withPlan = (content, fn) => {
  const root = mkdtempSync(join(tmpdir(), "wave-plan-"))
  const file = join(root, ".ca-plans", "order", "plan.md")
  mkdirSync(join(root, ".ca-plans", "order"), { recursive: true })
  writeFileSync(file, content)
  try {
    fn(file, root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test("wave-plan-check: blocks two clusters of one wave touching the same file", () => {
  withPlan(
    plan(
      "apps/api/src/modules/order/infrastructure/repositories/order.repository.ts"
    ),
    (file) => {
      const { code, stderr } = runHook("wave-plan-check", {
        tool_input: { file_path: file },
      })

      assert.equal(code, 2)
      assert.match(stderr, /Wave 1: C1 and C2 both touch/)
    }
  )
})

test("wave-plan-check: passes a plan whose sibling clusters own disjoint files", () => {
  withPlan(
    plan("apps/api/src/modules/order/application/create-order.use-case.ts"),
    (file) => {
      const { code, stderr } = runHook("wave-plan-check", {
        tool_input: { file_path: file },
      })

      assert.equal(code, 0)
      assert.equal(stderr, "")
    }
  )
})

test("wave-plan-check: checks a ca-full-cycle run plan the same way", () => {
  const root = mkdtempSync(join(tmpdir(), "wave-plan-"))
  const dir = join(root, ".ca-plans", "checkout-funnel")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "plan.md")
  writeFileSync(
    file,
    plan(
      "apps/api/src/modules/order/infrastructure/repositories/order.repository.ts"
    ).replace(/- \*\*Touches\*\*: /g, "Touches: ")
  )
  try {
    const { code, stderr } = runHook("wave-plan-check", {
      tool_input: { file_path: file },
    })

    assert.equal(code, 2)
    assert.match(stderr, /Wave 1: C1 and C2 both touch/)
    assert.match(stderr, /ca-full-cycle plan\.md § Cross-check/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("wave-plan-check: ignores any file that is not a task plan", () => {
  withPlan(
    plan(
      "apps/api/src/modules/order/infrastructure/repositories/order.repository.ts"
    ),
    (_file, root) => {
      const other = join(root, "tasks.md")
      writeFileSync(
        other,
        plan(
          "apps/api/src/modules/order/infrastructure/repositories/order.repository.ts"
        )
      )
      assert.equal(
        runHook("wave-plan-check", { tool_input: { file_path: other } }).code,
        0
      )
    }
  )
})

test("wave-plan-check: malformed stdin exits 0 silently", () => {
  const { code, stdout, stderr } = runHook("wave-plan-check", "not json")

  assert.equal(code, 0)
  assert.equal(stdout, "")
  assert.equal(stderr, "")
})

const runPlan = (tasks, rows) => `# Plan

## Wave Plan

| Wave | Cluster | Tasks (order) | Files (Touches union) | Tier | Gate | Status |
${rows}

## Tasks

${tasks}
`

const plainTask = (id, touches, tests) => `### ${id}: task
Touches: \`${touches}\`
Depends on: none
Done when: the list shows the column (AC-01)
Tests: ${tests}  ·  Gate: quick
`

test("wave-plan-check: a plain `Tests:` line naming a sibling's spec is not ownership", () => {
  const spec = "apps/api/src/modules/order/order.repository.spec.ts"
  withPlan(
    runPlan(
      plainTask(
        "T1",
        "apps/api/src/modules/order/order.repository.ts",
        "none — existing: `" + spec + "` already asserts it"
      ) +
        "\n" +
        plainTask("T2", spec, "unit — a wrong sort order"),
      "| 1 | C1 | T1 | … | mid/medium | scoped | pending |\n| 1 | C2 | T2 | … | mid/medium | scoped | pending |"
    ),
    (file) => {
      const { code } = runHook("wave-plan-check", {
        tool_input: { file_path: file },
      })
      assert.equal(code, 0)
    }
  )
})

test("wave-plan-check: a fix cluster row with the cause in Status is read as its own wave", () => {
  const repo = "apps/api/src/modules/order/order.repository.ts"
  withPlan(
    runPlan(
      plainTask("T1", repo, "unit — a wrong filter") +
        "\n" +
        plainTask("T2", repo, "unit — the fix"),
      "| 1 | C1 | T1 | … | mid/medium | scoped | done abc1234 |\n| 2 (last) | F1 | T2 | … | mid/medium | none — Final gate | running · fix of wave 1 · cause: plan |"
    ),
    (file) => {
      const { code } = runHook("wave-plan-check", {
        tool_input: { file_path: file },
      })
      assert.equal(code, 0)
    }
  )
})
