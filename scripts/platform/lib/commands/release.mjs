import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { runPreflight as runReleasePreflight } from "../../release-preflight.mjs"
import { EXIT_CODES } from "../exit-codes.mjs"
import { readLatestChangelogVersion } from "../kernel-version.mjs"

// `parseArgs` aceita qualquer `--x` em silêncio, então sem esta lista uma flag
// desconhecida cai no caminho default e dispara uma release.
export const RELEASE_FLAGS = Object.freeze(["push", "help"])

export const RELEASE_USAGE = [
  "uso: pnpm platform release [--push]",
  "",
  "  --push   empurra main para a origin antes de disparar",
  "",
  "Roda o preflight da última seção do changelog e dispara o template-release.yml para o",
  "HEAD de main (`gh workflow run`). A CI roda o gate completo e corta a tag",
  "nesse commit — nunca aqui. Acompanhe com `gh run list --workflow=template-release.yml`.",
].join("\n")

export function unknownReleaseFlags(options = {}) {
  return Object.keys(options).filter((flag) => !RELEASE_FLAGS.includes(flag))
}

function defaultExec(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options })
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr:
      result.stderr ??
      (result.error ? String(result.error.message ?? result.error) : ""),
  }
}

function defaultLog(line) {
  process.stdout.write(`${line}\n`)
}

// O CLI da plataforma vai para o produto gerado, e este subcomando vai junto (o
// `cli.mjs` o importa estaticamente). `catalog/` só existe no template — mesma
// sonda do job `detect` do ci.yml.
function refusalReason({ isTemplate, branch, statusOutput }) {
  if (!isTemplate) {
    return "release — comando exclusivo do template (não há `catalog/` aqui); um produto não corta tags da plataforma"
  }
  if (branch !== "main") {
    return `release — HEAD não está em "main" (está em "${branch}")`
  }
  if (statusOutput.length > 0) {
    return "release — a árvore de trabalho tem alterações não commitadas"
  }
  return undefined
}

export async function releaseCommand({
  push = false,
  cwd = process.cwd(),
  exec = defaultExec,
  runPreflight = runReleasePreflight,
  log = defaultLog,
} = {}) {
  const git = (...args) => exec("git", args, { cwd })

  const reason = refusalReason({
    isTemplate: existsSync(path.join(cwd, "catalog")),
    branch: git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim(),
    statusOutput: git("status", "--porcelain").stdout.trim(),
  })
  if (reason) {
    log(reason)
    return EXIT_CODES.USAGE_ERROR
  }

  const fetched = git("fetch", "--quiet", "--tags", "origin", "main")
  if (fetched.status !== 0) {
    log(
      `release — \`git fetch origin main\` falhou; sem a origin não dá para saber se a tag já existe\n${fetched.stderr.trim()}`
    )
    return EXIT_CODES.DISPATCH_FAILED
  }

  const version = readLatestChangelogVersion(
    path.join(cwd, "docs/dev/template-changelog.md")
  )
  const preflightExit = await runPreflight({
    version,
    repoRoot: cwd,
    exec,
    log,
  })
  if (preflightExit !== EXIT_CODES.OK) return preflightExit

  const sha = git("rev-parse", "HEAD").stdout.trim()
  const onOrigin =
    git("merge-base", "--is-ancestor", "HEAD", "origin/main").status === 0
  if (!onOrigin) {
    if (!push) {
      log(
        `release — HEAD (${sha.slice(0, 7)}) ainda não está na origin; rode \`git push origin main\` ou repita com --push`
      )
      return EXIT_CODES.USAGE_ERROR
    }
    const pushed = git("push", "origin", "main")
    if (pushed.status !== 0) {
      log(
        `release — \`git push origin main\` falhou (exit ${pushed.status}); rode \`git pull\` e repita\n${pushed.stderr.trim()}`
      )
      return EXIT_CODES.DISPATCH_FAILED
    }
  }

  const dispatched = exec(
    "gh",
    [
      "workflow",
      "run",
      "template-release.yml",
      "--ref",
      "main",
      "-f",
      `sha=${sha}`,
    ],
    { cwd }
  )
  if (dispatched.status !== 0) {
    log(
      `release — \`gh workflow run template-release.yml\` falhou (exit ${dispatched.status}); nada foi disparado\n${dispatched.stderr.trim()}`
    )
    return EXIT_CODES.DISPATCH_FAILED
  }

  log(
    `release — v${version} disparada para ${sha.slice(0, 7)}; a CI corta a tag quando o gate passar — acompanhe com \`gh run list --workflow=template-release.yml\``
  )
  return EXIT_CODES.OK
}
