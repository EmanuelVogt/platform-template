import { test } from "node:test"
import assert from "node:assert/strict"
import { promote } from "../../promote.mjs"

const setup = ({
  isTemplate = false,
  ancestor = 0,
  commits = "abc123 feat: x\n",
  argv = [],
} = {}) => {
  const calls = []
  const out = []
  const err = []
  const exec = (cmd, args) => {
    calls.push([cmd, ...args])
    if (args[0] === "merge-base") {
      const productionIsAncestor =
        args[1] === "--is-ancestor" &&
        args[2] === "origin/production" &&
        args[3] === "origin/develop"
      return {
        status: productionIsAncestor ? ancestor : 1,
        stdout: "",
        stderr: "",
      }
    }
    if (args[0] === "log") return { status: 0, stdout: commits, stderr: "" }
    if (cmd === "pnpm") return { status: 0, stdout: "v1.2.0\n", stderr: "" }
    return { status: 0, stdout: "", stderr: "" }
  }
  const code = promote({
    argv,
    exec,
    isTemplate,
    log: (m) => out.push(m),
    error: (m) => err.push(m),
  })
  const pushes = calls.filter((c) => c[1] === "push")
  return { code, calls, out, err, pushes }
}

test("template repository refuses and names pnpm platform release", () => {
  const r = setup({ isTemplate: true })
  assert.equal(r.code, 1)
  assert.match(r.err.join("\n"), /pnpm platform release/)
  assert.equal(r.calls.length, 0)
})

test("refuses when origin/production is not an ancestor of origin/develop", () => {
  const r = setup({ ancestor: 1 })
  assert.equal(r.code, 1)
  assert.match(r.err.join("\n"), /ancestral/)
  assert.equal(r.pushes.length, 0)
})

test("the ancestor check asks whether origin/production is an ancestor of origin/develop", () => {
  const r = setup()
  assert.deepEqual(
    r.calls.find((c) => c[1] === "merge-base"),
    [
      "git",
      "merge-base",
      "--is-ancestor",
      "origin/production",
      "origin/develop",
    ]
  )
  assert.equal(r.code, 0)
  assert.equal(r.pushes.length, 1)
})

test("nothing to promote exits 0 without pushing", () => {
  const r = setup({ commits: "" })
  assert.equal(r.code, 0)
  assert.equal(r.pushes.length, 0)
})

test("--dry-run prints commits and the bumped version, never pushes", () => {
  const r = setup({ argv: ["--dry-run"] })
  assert.equal(r.code, 0)
  assert.match(r.out.join("\n"), /abc123 feat: x/)
  assert.match(r.out.join("\n"), /v1\.2\.0/)
  assert.equal(r.pushes.length, 0)
})

test("happy path pushes exactly origin/develop to refs/heads/production", () => {
  const r = setup()
  assert.equal(r.code, 0)
  assert.deepEqual(r.pushes, [
    ["git", "push", "origin", "origin/develop:refs/heads/production"],
  ])
})
