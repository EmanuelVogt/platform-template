import { spawnSync } from "node:child_process"
import path from "node:path"
import semver from "semver"
import { entryTagName, readEntryTags, entryTagSlug } from "./lib/entry-tags.mjs"
import { EXIT_CODES } from "./lib/exit-codes.mjs"
import { isMain } from "./lib/is-main.mjs"

function defaultExec(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options })
  return { status: result.status ?? 1, stdout: result.stdout ?? "" }
}

function git(exec, repoRoot, args) {
  const result = exec("git", args, { cwd: repoRoot })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} falhou (status ${result.status})`)
  }
  return result.stdout
}

// Lê os manifests da árvore do `sha`, não do working tree: a tag certifica o
// commit que o release resolveu, e o checkout do job pode estar em outro.
function manifestsAt({ repoRoot, exec, sha }) {
  const files = git(exec, repoRoot, [
    "ls-tree",
    "-r",
    "--name-only",
    sha,
    "catalog",
  ])
    .split("\n")
    .filter((file) => path.posix.basename(file) === "module.json")
  return files.map((file) =>
    JSON.parse(git(exec, repoRoot, ["show", `${sha}:${file}`]))
  )
}

// Corta `catalog/<entrada>[-<variant>]@<versão>` em `sha` para cada entrada cuja
// tag ainda não existe; nunca move nem reescreve uma existente — idempotente.
// A tag da entrada é leve de propósito: `copier` grava o que `git describe --tags`
// devolve, e no mesmo commit o `describe` prefere a tag anotada (`vX.Y.Z`) à leve.
// Anotada, a tag de entrada (cortada depois) ganharia pela data e viraria `_commit`.
export function cutEntryTags({
  repoRoot,
  sha,
  push = false,
  exec = defaultExec,
}) {
  const existing = readEntryTags({ remote: repoRoot, cwd: repoRoot, exec })
  if (!existing) throw new Error("não foi possível listar as tags de entrada")
  const created = []
  const skipped = []
  for (const manifest of manifestsAt({ repoRoot, exec, sha })) {
    const { name, variant, version } = manifest
    if (!name || !semver.valid(version)) {
      throw new Error(`module.json inválido: ${name ?? "(sem name)"}`)
    }
    const tag = entryTagName({ name, variant, version })
    if (existing.get(entryTagSlug({ name, variant }))?.includes(version)) {
      skipped.push(tag)
      continue
    }
    git(exec, repoRoot, ["tag", tag, sha])
    created.push(tag)
  }
  if (push && created.length > 0) {
    git(exec, repoRoot, ["push", "origin", ...created])
  }
  return { created, skipped }
}

if (isMain(import.meta.url, process.argv[1])) {
  const argv = process.argv.slice(2)
  const shaIndex = argv.indexOf("--sha")
  const sha = shaIndex === -1 ? undefined : argv[shaIndex + 1]
  if (!sha) {
    process.stderr.write("uso: cut-entry-tags.mjs --sha <sha> [--push]\n")
    process.exit(EXIT_CODES.USAGE_ERROR)
  }
  try {
    const { created, skipped } = cutEntryTags({
      repoRoot: process.cwd(),
      sha,
      push: argv.includes("--push"),
    })
    for (const tag of created) process.stdout.write(`criada ${tag}\n`)
    for (const tag of skipped) process.stdout.write(`existente ${tag}\n`)
    process.exit(EXIT_CODES.OK)
  } catch (err) {
    process.stderr.write(`${err.message}\n`)
    process.exit(1)
  }
}
