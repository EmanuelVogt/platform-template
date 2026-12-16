#!/usr/bin/env node
// Re-deletes the platform files a product removed on purpose. `copier update` re-creates any
// platform-owned file the new tag adds or the product deleted; the product lists those paths
// (one per line, `#` comments) in `.platform-deleted` at its root and this script, run by
// copier's `_tasks`, removes them again after every render. Anything outside the project
// root, `.git` and the list itself are refused. Harness tooling — not app code.
import { existsSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const LIST_FILE = ".platform-deleted"

export const applyDeleted = (root) => {
  const listFile = path.join(root, LIST_FILE)
  if (!existsSync(listFile)) return []
  const removed = []
  for (const raw of readFileSync(listFile, "utf8").split("\n")) {
    const entry = raw.trim()
    if (!entry || entry.startsWith("#")) continue
    const target = path.resolve(root, entry)
    const relative = path.relative(root, target)
    if (
      relative === "" ||
      relative.startsWith("..") ||
      path.isAbsolute(relative) ||
      relative === LIST_FILE ||
      relative === ".git" ||
      relative.startsWith(`.git${path.sep}`)
    )
      continue
    if (!existsSync(target)) continue
    rmSync(target, { recursive: true, force: true })
    removed.push(relative)
  }
  return removed
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const entry of applyDeleted(process.cwd()))
    console.log(`removed ${entry} (listed in ${LIST_FILE})`)
}
