// Porta do `next dev`: 3001 no checkout principal; num worktree, a mesma derivada do caminho que
// o shell Vite usa (`dev-port.mjs` de lá), para `pnpm dev:setup` tratar os dois igual.
import { createHash } from "node:crypto"
import { existsSync, statSync } from "node:fs"
import path from "node:path"

const MAIN_PORT = 3001
const WORKTREE_PORT_BASE = 5200
const WORKTREE_PORT_RANGE = 50

function findRepoRoot() {
  let dir = process.cwd()
  while (dir !== path.dirname(dir)) {
    if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir
    dir = path.dirname(dir)
  }
  return null
}

const root = findRepoRoot()
const git = root && path.join(root, ".git")
const linked = git && existsSync(git) && statSync(git).isFile()
const digest = createHash("sha1")
  .update(root ?? "")
  .digest()

process.stdout.write(
  `${linked ? WORKTREE_PORT_BASE + (digest[0] % WORKTREE_PORT_RANGE) : MAIN_PORT}\n`
)
