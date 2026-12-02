import { spawnSync } from "node:child_process"
import path from "node:path"
import semver from "semver"
import { EXIT_CODES } from "./lib/exit-codes.mjs"
import { isMain } from "./lib/is-main.mjs"
import {
  lintChildMigrationSteps,
  readChangelogSection,
  readLatestChangelogVersion,
  sectionFirstParagraph,
} from "./lib/kernel-version.mjs"
import { discoverEntries } from "./lib/entries.mjs"
import { stableTagsFromLsRemote } from "./lib/template-version.mjs"

function defaultExec(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options })
  return { status: result.status ?? 1, stdout: result.stdout ?? "" }
}

function changelogPathFor(repoRoot) {
  return path.join(repoRoot, "docs/dev/template-changelog.md")
}

// Tag anterior à que está sendo liberada: a mais recente que já existe no
// repositório (a tag de `version` ainda não existe — é checado antes desta
// chamada). Sem tag alguma, não há linha de base para o guard de entradas.
// Exportada: lib/lint.mjs (catalog:lint) reusa `entryChangedWithoutBump`
// daqui — não o contrário, pois este arquivo chega ao filho e lib/lint.mjs
// está em `_exclude` (copier.yml).
export function previousStableTag({ repoRoot, exec }) {
  const result = exec(
    "git",
    ["ls-remote", "--tags", "--refs", repoRoot, "v*"],
    { cwd: repoRoot }
  )
  const tags = stableTagsFromLsRemote(result.stdout ?? "")
  return tags.at(-1)
}

function moduleVersionAt({ repoRoot, exec, ref, entryDir }) {
  const relDir = path.relative(repoRoot, entryDir)
  const result = exec("git", ["show", `${ref}:${relDir}/module.json`], {
    cwd: repoRoot,
  })
  if (result.status !== 0) return undefined
  try {
    return JSON.parse(result.stdout).version
  } catch {
    return undefined
  }
}

// Os chamadores da regra não concordam sobre o que é "o estado atual":
// - `head`   — CI e `release-preflight`: medem o commit que vai virar tag;
// - `staged` — hook de pre-commit: mede o **índice**, porque ali `HEAD` é o
//   *pai* e o conserto que está sendo commitado é invisível.
// Ler `HEAD` dentro do hook travou o repositório em 2026-08-24: um commit que
// editou o CHANGELOG de uma entrada sem mover a versão deixou o commit
// seguinte sob `catalog/**` sem como passar — e o commit que consertava era
// justamente o barrado. O modo viaja pelo ambiente porque quem precisa dele
// é o `catalog-lint.mjs` chamado pelo lefthook, sem parâmetro para repassar
// (ver `lefthook-local.yml`); ausente, o modo é `head` — CI e
// `release-preflight` seguem inalterados.
export const ENTRY_BUMP_STATE_ENV = "PLATFORM_ENTRY_BUMP_STATE"

const ENTRY_BUMP_STATES = ["head", "staged"]

// `git show :<caminho>` (ref vazia) lê o estágio 0 do índice — o conteúdo
// exato que o commit em curso vai gravar.
const INDEX_REF = ""

function assertEntryBumpState(state) {
  if (!ENTRY_BUMP_STATES.includes(state)) {
    throw new Error(
      `estado inválido para a regra de bump: "${state}" — use "head" (CI, release-preflight) ou "staged" (hook de pre-commit)`
    )
  }
  return state
}

export function currentStateFromEnv(env = process.env) {
  const value = env[ENTRY_BUMP_STATE_ENV]
  return value === undefined || value === ""
    ? "head"
    : assertEntryBumpState(value)
}

// REL-04: uma entrada cujo diretório mudou desde a tag anterior mas cujo
// `module.json.version` permanece igual é a classe de bug do issue #9
// (colisão em 2.0.0). Entradas novas (sem baseline na tag anterior) ficam
// de fora — não há "sem bump" possível pra algo que ainda não existia.
export function entryChangedWithoutBump({
  repoRoot,
  exec,
  previousTag,
  entryDir,
  currentState = currentStateFromEnv(),
}) {
  const staged = assertEntryBumpState(currentState) === "staged"
  const relDir = path.relative(repoRoot, entryDir)
  const diffResult = exec(
    "git",
    staged
      ? ["diff", "--cached", "--quiet", previousTag, "--", relDir]
      : ["diff", "--quiet", previousTag, "HEAD", "--", relDir],
    { cwd: repoRoot }
  )
  if (diffResult.status === 0) return false
  const previousVersion = moduleVersionAt({
    repoRoot,
    exec,
    ref: previousTag,
    entryDir,
  })
  if (previousVersion === undefined) return false
  const currentVersion = moduleVersionAt({
    repoRoot,
    exec,
    ref: staged ? INDEX_REF : "HEAD",
    entryDir,
  })
  return currentVersion !== undefined && currentVersion === previousVersion
}

export async function runPreflight({
  version,
  repoRoot = process.cwd(),
  exec = defaultExec,
  log = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  const changelogPath = changelogPathFor(repoRoot)

  let latest
  try {
    latest = readLatestChangelogVersion(changelogPath)
  } catch (err) {
    log(`release-preflight — ${err.message}`)
    return EXIT_CODES.USAGE_ERROR
  }
  if (version !== latest) {
    log(
      `release-preflight — versão "${version}" não é a última seção do changelog ("${latest}")`
    )
    return EXIT_CODES.USAGE_ERROR
  }

  const tagCheck = exec("git", ["tag", "-l", `v${version}`], { cwd: repoRoot })
  if (tagCheck.stdout.trim().length > 0) {
    const tagged = exec("git", ["rev-list", "-n", "1", `v${version}`], {
      cwd: repoRoot,
    }).stdout.trim()
    const head = exec("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
    }).stdout.trim()
    if (tagged.length > 0 && tagged === head) {
      log(
        `release-preflight — OK: v${version} já aponta para este commit; retomando uma release pela metade`
      )
      return EXIT_CODES.OK
    }
    log(
      `release-preflight — a tag "v${version}" já existe (nada novo para liberar)`
    )
    return EXIT_CODES.ALREADY_INSTALLED
  }

  const previousTag = previousStableTag({ repoRoot, exec })
  if (previousTag) {
    for (const entryDir of discoverEntries(path.join(repoRoot, "catalog"))) {
      if (entryChangedWithoutBump({ repoRoot, exec, previousTag, entryDir })) {
        const relDir = path.relative(repoRoot, entryDir)
        log(
          `release-preflight — a entrada "${relDir}" mudou desde ${previousTag} sem bump de versão em module.json`
        )
        return EXIT_CODES.TEST_FAILURE
      }
    }
  }

  const isMajor = semver.minor(version) === 0 && semver.patch(version) === 0
  if (!isMajor) {
    const section = readChangelogSection(changelogPath, version)
    const lintResult = lintChildMigrationSteps(section, version)
    if (!lintResult.ok) {
      log(`release-preflight — ${lintResult.reason}`)
      return EXIT_CODES.MIGRATION_FAILURE
    }
  }

  log(`release-preflight — OK: v${version} pode ser tagueada`)
  return EXIT_CODES.OK
}

// Usado por `template-release.yml` para a mensagem da tag anotada (`git tag -a -m`).
export function preflightMessage({ version, repoRoot = process.cwd() } = {}) {
  const section = readChangelogSection(changelogPathFor(repoRoot), version)
  return sectionFirstParagraph(section)
}

// Usado por `template-release.yml` para as notas do GitHub Release. Não é um duplicado
// de `preflightMessage`: a tag anotada leva só o primeiro parágrafo, o Release
// leva a seção inteira — inclusive "### Child migration steps".
export function releaseNotes({ version, repoRoot = process.cwd() } = {}) {
  return readChangelogSection(changelogPathFor(repoRoot), version)
}

if (isMain(import.meta.url, process.argv[1])) {
  const argv = process.argv.slice(2)
  const messageIndex = argv.indexOf("--message")
  const notesIndex = argv.indexOf("--notes")
  if (messageIndex !== -1) {
    process.stdout.write(
      `${preflightMessage({ version: argv[messageIndex + 1] })}\n`
    )
    process.exit(EXIT_CODES.OK)
  } else if (notesIndex !== -1) {
    process.stdout.write(`${releaseNotes({ version: argv[notesIndex + 1] })}\n`)
    process.exit(EXIT_CODES.OK)
  } else {
    const exitCode = await runPreflight({ version: argv[0] })
    process.exit(exitCode ?? EXIT_CODES.OK)
  }
}
