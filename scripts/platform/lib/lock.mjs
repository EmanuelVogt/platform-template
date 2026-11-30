import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

export function readLock(filePath) {
  if (!existsSync(filePath)) {
    return { modules: {} }
  }
  const raw = readFileSync(filePath, "utf8")
  return JSON.parse(raw)
}

export function writeLock(filePath, lock) {
  writeFileSync(filePath, `${JSON.stringify(lock, null, 2)}\n`, "utf8")
}

// The kernel ships no module directory (only specs), so any directory under
// `apps/api/src/modules` is a vendored catalog entry — the only thing `module adopt` can register.
export function hasVendoredEntries(projectDir) {
  const modulesDir = path.join(projectDir, "apps", "api", "src", "modules")
  if (!existsSync(modulesDir)) return false
  return readdirSync(modulesDir, { withFileTypes: true }).some((e) =>
    e.isDirectory()
  )
}
