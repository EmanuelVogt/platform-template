import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Client } from "pg"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { createTestPool, testDatabaseUrl } from "../shared/test/int/db"

import { MIGRATION_LOCK_ID, runMigrations } from "./run-migrations"

import type { Pool } from "pg"

const FOLDER = join(__dirname, "..", "..", "drizzle", "migrations")

const LOCK_CONFIG = { connectionString: testDatabaseUrl() }

describe("runMigrations (integração)", () => {
  let pool: Pool

  beforeAll(() => {
    pool = createTestPool({ max: 1 })
  })

  afterAll(async () => {
    await pool.end()
  })

  it("espera o advisory lock de outra sessão antes de migrar, com pool de 1 conexão", async () => {
    const holder = new Client(LOCK_CONFIG)
    await holder.connect()
    await holder.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID])
    let done = false
    const run = runMigrations(pool, FOLDER, LOCK_CONFIG).then(() => {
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
    await holder.end()
    await run
    expect(done).toBe(true)
  })

  it("falha quando o journal tem entrada que o drizzle pulou (when no passado)", async () => {
    const folder = mkdtempSync(join(tmpdir(), "migrations-"))
    cpSync(FOLDER, folder, { recursive: true })
    const journalPath = join(folder, "meta", "_journal.json")
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: unknown[]
    }
    journal.entries.push({
      idx: 9999,
      version: "7",
      when: 1,
      tag: "9999_born_in_the_past",
      breakpoints: true,
    })
    writeFileSync(journalPath, JSON.stringify(journal))
    writeFileSync(join(folder, "9999_born_in_the_past.sql"), "SELECT 1;")

    await expect(runMigrations(pool, folder, LOCK_CONFIG)).rejects.toThrow(
      /não foram aplicadas/
    )
  })
})
