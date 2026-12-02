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
  } finally {
    await lockClient
      .query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID])
      .catch(() => undefined)
    await lockClient.end().catch(() => undefined)
  }
}
