import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runHook } from "./run-hook.mjs"

const templateDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "release-guard-"))
  mkdirSync(join(dir, "catalog"))
  return dir
}
const productDir = () => mkdtempSync(join(tmpdir(), "release-guard-child-"))

const bash = (command, dir, env = {}) =>
  runHook(
    "platform-release-guard",
    { tool_name: "Bash", tool_input: { command } },
    { env: { CLAUDE_PROJECT_DIR: dir, ...env } }
  )

test("release-guard: blocks a hand-cut version tag in the template", () => {
  const dir = templateDir()
  for (const command of [
    "git tag v4.3.0",
    "git tag -a v4.3.0 -m 'v4.3.0'",
    "git -C . tag -a v4.3.0 abc1234 -m x",
    "git fetch && git tag v4.3.0",
  ]) {
    const { code, stderr } = bash(command, dir)
    assert.equal(code, 2, command)
    assert.match(stderr, /template-release/)
    assert.match(stderr, /pnpm platform release/)
  }
})

test("release-guard: blocks pushing a version tag and gh release create", () => {
  const dir = templateDir()
  for (const command of [
    "git push origin v4.3.0",
    "git push origin refs/tags/v4.3.0",
    "git push --tags",
    "git push --follow-tags origin main",
    "gh release create v4.3.0 --notes x",
  ]) {
    assert.equal(bash(command, dir).code, 2, command)
  }
})

test("release-guard: leaves reads, deletes, catalog tags and main pushes alone", () => {
  const dir = templateDir()
  for (const command of [
    "git tag -l 'v4.*'",
    "git tag --list",
    "git tag -d v4.3.0",
    "git tag catalog/identity-single-tenant@3.1.0 abc1234",
    "git push origin catalog/identity-single-tenant@3.1.0",
    "git push origin main",
    "git ls-remote --tags origin 'v4*'",
    "gh release view v4.2.0",
    "pnpm platform release --push",
  ]) {
    const { code, stderr } = bash(command, dir)
    assert.equal(code, 0, `${command}: ${stderr}`)
  }
})

test("release-guard: silent in a product (no catalog/)", () => {
  const { code } = bash("git tag v1.0.0 && git push --tags", productDir())
  assert.equal(code, 0)
})

test("release-guard: PLATFORM_RELEASE_GUARD_OFF=1 bypasses the block", () => {
  const { code } = bash("git tag v4.3.0", templateDir(), {
    PLATFORM_RELEASE_GUARD_OFF: "1",
  })
  assert.equal(code, 0)
})
