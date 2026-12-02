import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { createTestPool } from "../shared/test/int/db"

import { MIGRATION_LOCK_ID, runMigrations } from "./run-migrations"

import type { Pool } from "pg"

const FOLDER = join(__dirname, "..", "..", "drizzle", "migrations")

describe("runMigrations (integração)", () => {
  let pool: Pool

  beforeAll(() => {
    pool = createTestPool()
  })

  afterAll(async () => {
    await pool.end()
  })

  it("espera o advisory lock de outra sessão antes de migrar", async () => {
    const holder = await pool.connect()
    await holder.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID])
    let done = false
    const run = runMigrations(pool, FOLDER).then(() => {
      done = true
    })
    await vi.waitFor(async () => {
      const { rowCount } = await pool.query(
        "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND wait_event = 'advisory'"
      )
      expect(rowCount).toBeGreaterThan(0)
    })
    expect(done).toBe(false)
    await holder.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID])
    holder.release()
    await run
    expect(done).toBe(true)
  })
})
