#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: repoRoot, encoding: "utf8" })
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
  }
}

// Promotes origin/develop to production by fast-forwarding the remote branch.
// `exec` and `isTemplate` are injectable so tests never touch a real repository.
export function promote({
  argv = [],
  exec = run,
  isTemplate = existsSync(join(repoRoot, "catalog")),
  log = console.log,
  error = console.error,
} = {}) {
  if (isTemplate) {
    error(
      "Repositório template: use `pnpm platform release`, não `pnpm release`."
    )
    return 1
  }

  const git = (...args) => exec("git", args)

  const fetched = git("fetch", "origin")
  if (fetched.status !== 0) {
    error(`git fetch falhou: ${fetched.stderr.trim()}`)
    return 1
  }

  const ancestor = git(
    "merge-base",
    "--is-ancestor",
    "origin/production",
    "origin/develop"
  )
  if (ancestor.status !== 0) {
    error(
      "origin/production não é ancestral de origin/develop: a promoção não seria fast-forward."
    )
    return 1
  }

  const commits = git(
    "log",
    "--oneline",
    "origin/production..origin/develop"
  ).stdout.trim()
  if (!commits) {
    log("Nada a promover: production já contém develop.")
    return 0
  }

  log(`Commits a promover:\n${commits}`)
  const bumped = exec("pnpm", [
    "exec",
    "git-cliff",
    "--unreleased",
    "--bumped-version",
  ])
  if (bumped.status === 0 && bumped.stdout.trim()) {
    log(`Próxima versão: ${bumped.stdout.trim()}`)
  }

  if (argv.includes("--dry-run")) {
    log("--dry-run: nada foi enviado.")
    return 0
  }

  const pushed = git("push", "origin", "origin/develop:refs/heads/production")
  if (pushed.status !== 0) {
    error(`git push falhou: ${pushed.stderr.trim()}`)
    return 1
  }
  log("production atualizado a partir de develop.")
  return 0
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(promote({ argv: process.argv.slice(2) }))
}
