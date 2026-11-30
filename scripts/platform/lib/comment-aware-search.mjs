import { spawnSync } from "node:child_process"
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { isMain } from "./is-main.mjs"
import { isStrippable, stripComments } from "./strip-comments.mjs"

// Shim de `grep`/`rg` para o `detect` de um advisory: uma ocorrência só em comentário de
// TS/JS não conta como match. Os arquivos citados são espelhados num diretório temporário
// com os comentários trocados por espaços e a ferramenta real roda sobre o espelho, com os
// mesmos flags e padrão — a semântica de status (0/1/2) é a dela.

const VALUE_FLAGS = new Set([
  "-e",
  "-f",
  "-g",
  "-t",
  "-T",
  "-m",
  "-A",
  "-B",
  "-C",
  "--regexp",
  "--file",
  "--glob",
  "--type",
  "--type-not",
  "--max-count",
  "--include",
  "--exclude",
  "--exclude-dir",
])
const SKIP_DIRS = new Set(["node_modules", ".git"])

function mirror(src, dest) {
  if (statSync(src).isDirectory()) {
    mkdirSync(dest, { recursive: true })
    for (const name of readdirSync(src)) {
      if (!SKIP_DIRS.has(name))
        mirror(path.join(src, name), path.join(dest, name))
    }
    return
  }
  mkdirSync(path.dirname(dest), { recursive: true })
  if (isStrippable(src)) {
    writeFileSync(dest, stripComments(readFileSync(src, "utf8")))
  } else {
    copyFileSync(src, dest)
  }
}

function splitArgs(args) {
  const parts = []
  let patternSeen = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg.startsWith("-") && arg !== "-") {
      parts.push({ kind: "flag", value: arg })
      if (VALUE_FLAGS.has(arg) && i + 1 < args.length) {
        parts.push({ kind: "flag", value: args[++i] })
        if (arg === "-e" || arg === "--regexp") patternSeen = true
      }
    } else if (!patternSeen) {
      patternSeen = true
      parts.push({ kind: "pattern", value: arg })
    } else {
      parts.push({ kind: "path", value: arg })
    }
  }
  return parts
}

const exists = (file) => {
  try {
    statSync(file)
    return true
  } catch {
    return false
  }
}

// Sem caminho explícito (stdin, diretório corrente) a ferramenta real roda direto, sem espelho.
export function runCommentAware(tool, args, { cwd = process.cwd(), realPath }) {
  const parts = splitArgs(args)
  const run = (argv, runCwd) =>
    spawnSync(tool, argv, {
      cwd: runCwd,
      stdio: "inherit",
      env: { ...process.env, PATH: realPath },
    }).status ?? 2
  if (!parts.some((part) => part.kind === "path")) return run(args, cwd)

  const root = mkdtempSync(path.join(tmpdir(), "comment-aware-"))
  try {
    const mapped = parts.map((part) => {
      if (part.kind !== "path") return part.value
      const abs = path.resolve(cwd, part.value)
      if (!exists(abs)) return part.value
      const rel = path.relative(cwd, abs)
      const inside = rel && !rel.startsWith("..") && !path.isAbsolute(rel)
      const target = inside ? rel : path.join("__abs__", abs)
      mirror(abs, path.join(root, target))
      return target
    })
    return run(mapped, root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  const [tool, ...args] = process.argv.slice(2)
  process.exit(
    runCommentAware(tool, args, { realPath: process.env.DETECT_REAL_PATH })
  )
}
