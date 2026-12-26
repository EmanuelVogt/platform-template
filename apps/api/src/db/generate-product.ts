import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { PRODUCT_MIGRATION_MIN } from "./migration-ranges"

// `drizzle-kit generate` nomeia a migration pelo índice do journal (`0005_x`),
// mas as migrations de negócio do produto vivem a partir de 1000 (AD-015), longe
// das do kernel e das entradas de catálogo. Este wrapper gera e renomeia o `.sql`
// e o `tag` do journal; `idx`, `when` e o snapshot ficam como o drizzle-kit
// escreveu — o migrator casa o `.sql` pelo `tag`, não pelo número.

const MIGRATIONS_DIR = join(process.cwd(), "drizzle", "migrations")
const NAME_RE = /^[a-z][a-z0-9_]*$/

type Journal = { entries: { idx: number; tag: string }[] }

function journalPathOf(migrationsDir: string): string {
  return join(migrationsDir, "meta", "_journal.json")
}

export function readTags(migrationsDir: string): string[] {
  const raw = readFileSync(journalPathOf(migrationsDir), "utf8")
  return (JSON.parse(raw) as Journal).entries.map((entry) => entry.tag)
}

// Menor número >= 1000 acima de todos os já usados no journal.
export function nextProductNumber(tags: readonly string[]): number {
  const used = tags
    .map((tag) => Number(/^(\d+)_/.exec(tag)?.[1]))
    .filter((number) => number >= PRODUCT_MIGRATION_MIN)
  return used.length === 0 ? PRODUCT_MIGRATION_MIN : Math.max(...used) + 1
}

// Renomeia a única entrada que não estava em `previousTags`. Devolve o tag novo.
export function renameGeneratedMigration(
  migrationsDir: string,
  previousTags: readonly string[]
): string {
  const journalPath = journalPathOf(migrationsDir)
  const raw = readFileSync(journalPath, "utf8")
  const journal = JSON.parse(raw) as Journal
  const known = new Set(previousTags)
  const created = journal.entries.filter((entry) => !known.has(entry.tag))
  const [entry] = created
  if (created.length !== 1 || entry === undefined) {
    throw new Error(
      `o drizzle-kit deveria registrar exatamente 1 migration nova, registrou ${created.length}`
    )
  }

  const slug = entry.tag.replace(/^\d+_/, "")
  const newTag = `${nextProductNumber(previousTags)}_${slug}`
  const from = join(migrationsDir, `${entry.tag}.sql`)
  if (!existsSync(from)) {
    throw new Error(`${entry.tag}.sql não existe em ${migrationsDir}`)
  }

  renameSync(from, join(migrationsDir, `${newTag}.sql`))
  entry.tag = newTag
  const trailingNewline = raw.endsWith("\n") ? "\n" : ""
  writeFileSync(
    journalPath,
    `${JSON.stringify(journal, null, 2)}${trailingNewline}`,
    "utf8"
  )
  return newTag
}

/** `generate` roda o drizzle-kit. Devolve o exit code do processo. */
export function generateProductMigration(
  migrationsDir: string,
  name: string | undefined,
  generate: (name: string) => void
): number {
  if (name === undefined || !NAME_RE.test(name)) {
    console.error(
      "uso: pnpm --filter api db:generate:product <nome_em_snake_case>"
    )
    return 1
  }

  const previousTags = readTags(migrationsDir)
  generate(name)
  const newTag = renameGeneratedMigration(migrationsDir, previousTags)
  console.info(`[migrations] ${newTag}.sql gerada na faixa do produto`)
  return 0
}

// Só executa quando rodado direto (ts-node), não quando importado por teste.
if (require.main === module) {
  process.exitCode = generateProductMigration(
    MIGRATIONS_DIR,
    process.argv[2],
    (name) => {
      execFileSync(
        "pnpm",
        ["exec", "drizzle-kit", "generate", "--name", name],
        { stdio: "inherit" }
      )
    }
  )
}
