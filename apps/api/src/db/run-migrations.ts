import { migrate } from "drizzle-orm/node-postgres/migrator"

import { createDrizzle } from "../shared/infra/database/drizzle.provider"

import * as schema from "./schema"

import type { Pool } from "pg"

export const MIGRATION_LOCK_ID = 7_351_204_001

export async function runMigrations(
  pool: Pool,
  migrationsFolder: string
): Promise<void> {
  const lockClient = await pool.connect()
  try {
    await lockClient.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID])
    await migrate(createDrizzle(pool, schema), { migrationsFolder })
  } finally {
    await lockClient
      .query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID])
      .catch(() => undefined)
    lockClient.release()
  }
}
