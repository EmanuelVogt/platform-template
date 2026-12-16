import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parse } from "yaml"
import { readFileSync } from "node:fs"
import { applyDeleted } from "../apply-deleted.mjs"

const fixture = (list) => {
  const root = mkdtempSync(join(tmpdir(), "apply-deleted-"))
  mkdirSync(join(root, "apps/web/app/inicio"), { recursive: true })
  writeFileSync(join(root, "apps/web/app/inicio/page.tsx"), "x")
  writeFileSync(join(root, "keep.txt"), "x")
  if (list !== null) writeFileSync(join(root, ".platform-deleted"), list)
  return root
}

test("removes the listed paths, files and directories alike, skipping comments", () => {
  const root = fixture("# dropped when the routes moved\napps/web/app/inicio\n")
  assert.deepEqual(applyDeleted(root), ["apps/web/app/inicio"])
  assert.equal(existsSync(join(root, "apps/web/app/inicio")), false)
  assert.equal(existsSync(join(root, "keep.txt")), true)
})

test("is a no-op without the list and idempotent with it", () => {
  assert.deepEqual(applyDeleted(fixture(null)), [])
  const root = fixture("keep.txt\n")
  assert.deepEqual(applyDeleted(root), ["keep.txt"])
  assert.deepEqual(applyDeleted(root), [])
})

test("refuses the root, the list itself, .git and anything outside the root", () => {
  const root = fixture("..\n../outside\n.\n.platform-deleted\n.git\n/etc\n")
  assert.deepEqual(applyDeleted(root), [])
  assert.equal(existsSync(join(root, ".platform-deleted")), true)
})

test("copier.yml runs it after the manifest prune and never in a pretend run", () => {
  const tasks = parse(
    readFileSync(new URL("../../../copier.yml", import.meta.url), "utf8")
  )._tasks
  const index = tasks.findIndex((t) => t.command?.includes("apply-deleted.mjs"))
  assert.ok(index > 0, "task missing or before the manifest prune")
  assert.match(tasks[index].when, /not _copier_conf\.pretend/)
})
