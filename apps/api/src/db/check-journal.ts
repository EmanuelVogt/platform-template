import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"

import { PRODUCT_MIGRATION_MIN } from "./migration-ranges"

// O migrator só aplica entrada cujo `when` seja maior que o maior `created_at`
// já registrado no banco. Migration que entra na base com `when` retroativo
// passa a ser ignorada em todo boot dos ambientes que já foram além dela — em
// silêncio, para sempre. Foi o que travou a homologação em 2026-07 e o que este
// check existe para barrar antes do push.

type GitRunner = (args: readonly string[]) => string | null

const BASE_CANDIDATES = ["develop", "main", "master"]

const runGit: GitRunner = (args) => {
  try {
    return execFileSync("git", [...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
  } catch {
    return null
  }
}

// Branch padrão do origin: PLATFORM_MAIN_BRANCH (o mesmo nome que os hooks
// usam), senão o alvo de origin/HEAD, senão o primeiro candidato que o origin
// tem; sem nenhum, `origin/main`.
export function resolveBaseRef(
  git: GitRunner,
  env: Readonly<Record<string, string | undefined>>
): string {
  const override = env.PLATFORM_MAIN_BRANCH?.trim()
  if (override) return `origin/${override}`
  const head = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
  if (head) return head
  const found = BASE_CANDIDATES.find(
    (name) =>
      git([
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/remotes/origin/${name}`,
      ]) !== null
  )
  return `origin/${found ?? "main"}`
}

const BASE_REF = resolveBaseRef(runGit, process.env)
const JOURNAL_REPO_PATH = "apps/api/drizzle/migrations/meta/_journal.json"
const MIGRATIONS_DIR = join(process.cwd(), "drizzle", "migrations")
// Lock do produto, na raiz do monorepo (cwd = apps/api). O template em si não
// tem lock: nele só passam tag do kernel e tag de produto.
const LOCK_PATH = resolve(process.cwd(), "..", "..", ".platform-modules.lock")

// Passo entre `when` consecutivos, seguindo o padrão das entradas recentes.
const WHEN_STEP = 10_000_000

export type JournalEntry = {
  readonly idx: number
  readonly when: number
  readonly tag: string
}

type BaselineReset = {
  readonly newBaseline: string
  readonly droppedTags: readonly string[]
}

function toEntry(value: unknown, position: number): JournalEntry {
  if (typeof value !== "object" || value === null) {
    throw new Error(`entrada ${position} do journal não é um objeto`)
  }
  const { idx, when, tag } = value as Record<string, unknown>
  if (
    typeof idx !== "number" ||
    typeof when !== "number" ||
    typeof tag !== "string"
  ) {
    throw new Error(
      `entrada ${position} do journal não tem idx/when/tag válidos`
    )
  }
  return { idx, when, tag }
}

export function parseJournal(raw: string): JournalEntry[] {
  const data: unknown = JSON.parse(raw)
  if (typeof data !== "object" || data === null) {
    throw new Error("journal não é um objeto")
  }
  const { entries } = data as Record<string, unknown>
  if (!Array.isArray(entries)) {
    throw new Error("journal não tem a lista `entries`")
  }
  return entries.map(toEntry)
}

// Journal publicado na base. Ausente quando o ref não foi buscado ainda (clone
// raso, CI sem fetch) — nesse caso só as checagens locais rodam.
function readBaseEntries(): JournalEntry[] | null {
  try {
    const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    const raw = execFileSync(
      "git",
      ["show", `${BASE_REF}:${JOURNAL_REPO_PATH}`],
      {
        encoding: "utf8",
        cwd: root,
        stdio: ["ignore", "pipe", "ignore"],
      }
    )
    return parseJournal(raw)
  } catch {
    return null
  }
}

const KERNEL_TAG_RE = /^\d{4}_kernel_/
const TAG_NUMBER_RE = /^(\d+)_/

// Migrations de entrada de catálogo que o `module add` registrou no lock
// (`modules.<entry>.migrations`, nomes de arquivo `.sql`), como tags.
export function readLockMigrationTags(raw: string | null): Set<string> {
  const tags = new Set<string>()
  if (raw === null) return tags
  const data: unknown = JSON.parse(raw)
  const modules =
    typeof data === "object" && data !== null
      ? (data as Record<string, unknown>).modules
      : undefined
  if (typeof modules !== "object" || modules === null) return tags
  for (const entry of Object.values(modules)) {
    const migrations =
      typeof entry === "object" && entry !== null
        ? (entry as Record<string, unknown>).migrations
        : undefined
    if (!Array.isArray(migrations)) continue
    for (const file of migrations) {
      if (typeof file === "string") tags.add(file.replace(/\.sql$/, ""))
    }
  }
  return tags
}

// Toda tag é do kernel (`NNNN_kernel_<slug>`), de entrada de catálogo (gravada no
// lock) ou de produto com número >= 1000. `drizzle-kit generate` nomeia pelo
// índice do journal (`0005_x`), então migration de produto gerada sem
// `db:generate:product` cai aqui.
export function checkTagRanges(
  entries: readonly JournalEntry[],
  lockTags: ReadonlySet<string>,
  problems: string[]
): void {
  for (const entry of entries) {
    if (KERNEL_TAG_RE.test(entry.tag) || lockTags.has(entry.tag)) continue
    const number = Number(TAG_NUMBER_RE.exec(entry.tag)?.[1])
    if (number >= PRODUCT_MIGRATION_MIN) continue
    problems.push(
      `${entry.tag}: tag fora das faixas — migration de produto precisa de número >= ${PRODUCT_MIGRATION_MIN}, ` +
        `e as do kernel (NNNN_kernel_*) e de entrada de catálogo (.platform-modules.lock) são as únicas abaixo disso. ` +
        `Renomeie o .sql e o tag do journal, ou gere com \`pnpm --filter api db:generate:product <nome>\``
    )
  }
}

// A faixa só vale para o que entra agora: migration já na base pode estar
// aplicada e nunca é renomeada — inclusive a de entrada adotada (`module adopt`
// grava `migrations: []` no lock) ou a de produto com número antigo.
export function entriesAddedSince(
  entries: readonly JournalEntry[],
  base: readonly JournalEntry[]
): JournalEntry[] {
  const baseTags = new Set(base.map((entry) => entry.tag))
  return entries.filter((entry) => !baseTags.has(entry.tag))
}

function checkFilePairing(
  migrationsDir: string,
  entries: readonly JournalEntry[],
  problems: string[]
): void {
  const tags = new Set(entries.map((entry) => entry.tag))
  for (const entry of entries) {
    if (!existsSync(join(migrationsDir, `${entry.tag}.sql`))) {
      problems.push(
        `${entry.tag}: está no journal mas o .sql não existe — o migrate quebra no boot`
      )
    }
  }
  const orphans = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .map((file) => file.replace(/\.sql$/, ""))
    .filter((name) => !tags.has(name))
  for (const orphan of orphans) {
    problems.push(`${orphan}.sql: não está no journal — nunca vai rodar`)
  }
}

export function checkWhenOrdering(
  entries: JournalEntry[],
  problems: string[]
): void {
  const byWhen = new Map<number, string>()
  for (const entry of entries) {
    const owner = byWhen.get(entry.when)
    if (owner !== undefined) {
      problems.push(
        `${entry.tag}: usa o when ${entry.when}, já ocupado por ${owner} — timestamp repetido faz uma das duas ser pulada`
      )
      continue
    }
    byWhen.set(entry.when, entry.tag)
  }
  for (let index = 1; index < entries.length; index += 1) {
    const previous = entries[index - 1]
    const current = entries[index]
    if (previous === undefined || current === undefined) continue
    if (current.when <= previous.when) {
      problems.push(
        `${current.tag}: when ${current.when} não é maior que o de ${previous.tag} (${previous.when}) — a ordem do journal precisa ser crescente`
      )
    }
  }
}

// A regra contra a base pressupõe continuidade — o branch acrescenta a uma cadeia
// que os ambientes já rodaram. Num reset de baseline declarado a cadeia recomeça
// (o produto adota a nova base com `pnpm platform module adopt` em vez de migrar
// por cima), então não existe ambiente migrado cuja ordem pudesse ser violada.
// Os três sinais só coexistem num reset: baseline nova no idx 0, baseline da base
// sumida do branch, e cadeia publicada encolhida além dela. O terceiro é o que
// barra um mero renomeio da baseline, que satisfaz os dois primeiros sem recriar
// a base do zero.
export function detectBaselineReset(
  entries: readonly JournalEntry[],
  base: readonly JournalEntry[]
): BaselineReset | null {
  const branchBaseline = entries.find((entry) => entry.idx === 0)
  const baseBaseline = base.find((entry) => entry.idx === 0)
  if (branchBaseline === undefined || baseBaseline === undefined) return null

  const branchTags = new Set(entries.map((entry) => entry.tag))
  const baseTags = new Set(base.map((entry) => entry.tag))
  if (baseTags.has(branchBaseline.tag)) return null
  if (branchTags.has(baseBaseline.tag)) return null

  const droppedTags = base
    .filter((entry) => !branchTags.has(entry.tag))
    .map((entry) => entry.tag)
  const droppedBeyondBaseline = droppedTags.filter(
    (tag) => tag !== baseBaseline.tag
  )
  if (droppedBeyondBaseline.length === 0) return null

  return { newBaseline: branchBaseline.tag, droppedTags }
}

// A checagem decisiva: migration nova precisa vir depois de tudo que já foi
// publicado, senão nasce no passado dos ambientes que já rodaram a base.
export function checkAgainstBase(
  entries: JournalEntry[],
  base: JournalEntry[],
  problems: string[],
  warnings: string[],
  baseRef: string = BASE_REF
): void {
  const baseTags = new Set(base.map((entry) => entry.tag))
  const baseMaxWhen = Math.max(...base.map((entry) => entry.when))
  const added = entries.filter((entry) => !baseTags.has(entry.tag))
  const reset = detectBaselineReset(entries, base)
  let suggestion = baseMaxWhen

  if (reset === null) {
    for (const entry of added) {
      if (entry.when <= baseMaxWhen) {
        suggestion += WHEN_STEP
        problems.push(
          `${entry.tag}: when ${entry.when} não passa do último de ${baseRef} (${baseMaxWhen}). ` +
            `A migration nasceria no passado e seria ignorada para sempre nos ambientes já migrados. Use when ${suggestion}.`
        )
      }
    }
  } else {
    warnings.push(
      `reset de baseline detectado: ${reset.newBaseline} substitui a baseline de ${baseRef} e ` +
        `${reset.droppedTags.length} entrada(s) publicada(s) sumiram (${reset.droppedTags.join(", ")}). ` +
        `A cadeia publicada recomeça em vez de continuar, então a regra de ordem contra ${baseRef} não se aplica e foi pulada.`
    )
  }

  const baseDuplicateIdx = new Set<number>()
  const seenInBase = new Set<number>()
  for (const entry of base) {
    if (seenInBase.has(entry.idx)) baseDuplicateIdx.add(entry.idx)
    seenInBase.add(entry.idx)
  }
  // Duplicata herdada da base fica de fora: renomear migration já aplicada não
  // conserta nada (o migrator lê o `tag`, não o número) e só reescreve história.
  const seen = new Set<number>()
  for (const entry of entries) {
    if (seen.has(entry.idx) && !baseDuplicateIdx.has(entry.idx)) {
      problems.push(
        `${entry.tag}: o número ${entry.idx} já é de outra migration — renumere antes do merge`
      )
    }
    seen.add(entry.idx)
  }
}

/**
 * Base inalcançável: localmente é aviso (dev sem `git fetch`); na CI é falha —
 * o passo verde sem ter comparado nada é o pior resultado (shallow clone).
 * Repositório sem remote `origin` (filho recém-gerado pelo `catalog:check`)
 * não tem base nenhuma para comparar: só avisa, mesmo na CI.
 */
export function reportMissingBase(
  baseRef: string,
  env: Readonly<Record<string, string | undefined>>,
  problems: string[],
  warnings: string[],
  originConfigured = true
): void {
  const message = `${baseRef} não encontrado — a checagem contra a base não rodou`
  if (!originConfigured) {
    warnings.push(`${message} (repositório sem remote origin)`)
  } else if (env.CI === "true") {
    problems.push(
      `${message}. Busque o histórico completo (actions/checkout com fetch-depth: 0).`
    )
  } else {
    warnings.push(`${message} (rode \`git fetch\`)`)
  }
}

type JournalCheckInput = {
  readonly migrationsDir: string
  readonly lockPath: string
  /** Journal publicado; `null` quando a base não foi alcançada. */
  readonly base: JournalEntry[] | null
  readonly baseRef: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly originConfigured: boolean
}

/** Roda todas as checagens e imprime o resultado. Devolve o exit code. */
export function runJournalCheck(input: JournalCheckInput): number {
  const { migrationsDir, lockPath, base, baseRef } = input
  const entries = parseJournal(
    readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8")
  )
  const problems: string[] = []
  const warnings: string[] = []

  checkFilePairing(migrationsDir, entries, problems)
  checkWhenOrdering(entries, problems)

  if (base === null) {
    reportMissingBase(
      baseRef,
      input.env,
      problems,
      warnings,
      input.originConfigured
    )
  } else {
    checkAgainstBase(entries, base, problems, warnings, baseRef)
    checkTagRanges(
      entriesAddedSince(entries, base),
      readLockMigrationTags(
        existsSync(lockPath) ? readFileSync(lockPath, "utf8") : null
      ),
      problems
    )
  }

  for (const warning of warnings) {
    console.warn(`[migrations] aviso: ${warning}`)
  }

  if (problems.length > 0) {
    console.error(`[migrations] ${problems.length} problema(s) no journal:`)
    for (const problem of problems) {
      console.error(`  - ${problem}`)
    }
    return 1
  }

  console.info(
    `[migrations] journal ok — ${entries.length} migrations em ordem`
  )
  return 0
}

// Só executa quando rodado direto (ts-node), não quando importado por teste.
if (require.main === module) {
  process.exitCode = runJournalCheck({
    migrationsDir: MIGRATIONS_DIR,
    lockPath: LOCK_PATH,
    base: readBaseEntries(),
    baseRef: BASE_REF,
    env: process.env,
    originConfigured: runGit(["remote", "get-url", "origin"]) !== null,
  })
}
