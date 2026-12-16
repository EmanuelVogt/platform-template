import { readMigrationFiles } from "drizzle-orm/migrator"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Client } from "pg"

import { createDrizzle } from "../shared/infra/database/drizzle.provider"

import * as schema from "./schema"

import type { ClientConfig, Pool } from "pg"

export const MIGRATION_LOCK_ID = 7_351_204_001

export async function runMigrations(
  pool: Pool,
  migrationsFolder: string,
  lockConfig: ClientConfig
): Promise<void> {
  // Fora do pool: com DATABASE_POOL_MAX=1 o lock seguraria a única conexão e o
  // migrator esperaria por ela para sempre.
  const lockClient = new Client(lockConfig)
  await lockClient.connect()
  try {
    await lockClient.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID])
    await migrate(createDrizzle(pool, schema), { migrationsFolder })
    await assertJournalApplied(pool, migrationsFolder)
  } finally {
    await lockClient
      .query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID])
      .catch(() => undefined)
    await lockClient.end().catch(() => undefined)
  }
}

// O drizzle só aplica entrada com `when` acima do último aplicado: uma entrada
// nascida no passado é pulada em silêncio. Comparar o journal com a tabela de
// controle (uma leitura) transforma esse pulo em falha do deploy.
async function assertJournalApplied(
  pool: Pool,
  migrationsFolder: string
): Promise<void> {
  const { rows } = await pool.query<{ hash: string }>(
    "SELECT hash FROM drizzle.__drizzle_migrations"
  )
  const applied = new Set(rows.map((row) => row.hash))
  const skipped = readMigrationFiles({ migrationsFolder }).filter(
    (migration) => !applied.has(migration.hash)
  )
  if (skipped.length > 0) {
    throw new Error(
      `${String(skipped.length)} migration(s) do journal não foram aplicadas ` +
        `(when ${skipped.map((m) => String(m.folderMillis)).join(", ")} abaixo da última aplicada?). ` +
        "Rode `pnpm --filter api db:check:journal`."
    )
  }
}
