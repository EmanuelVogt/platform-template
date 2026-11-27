import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  )
}

export function listFiles(dir) {
  return walk(dir)
    .map((f) => path.relative(dir, f).split(path.sep).join("/"))
    .sort()
}

// sha256 per project path, sorted, so the same input yields the same bytes
// and the publisher can diff against the live artifact's own hashes.
export function buildHashes(dir) {
  const hashes = {}
  for (const rel of listFiles(dir)) {
    hashes[rel] = createHash("sha256")
      .update(readFileSync(path.join(dir, rel)))
      .digest("hex")
  }
  return `${JSON.stringify(hashes, null, 2)}\n`
}
