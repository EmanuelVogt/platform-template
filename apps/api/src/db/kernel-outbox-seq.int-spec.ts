import { readFileSync } from "node:fs"
import { join } from "node:path"

import { Client } from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { testDatabaseUrl } from "../shared/test/int/db"

const FOLDER = join(__dirname, "..", "..", "drizzle", "migrations")
const SCRATCH_DB = `outbox_seq_${String(process.pid)}`

function statementsOf(tag: string): string[] {
  return readFileSync(join(FOLDER, `${tag}.sql`), "utf8").split(
    "--> statement-breakpoint"
  )
}

// No produto a migration fica no fim da cadeia dele, com outro número.
function seqTag(): string {
  const { entries } = JSON.parse(
    readFileSync(join(FOLDER, "meta", "_journal.json"), "utf8")
  ) as { entries: { tag: string }[] }
  const entry = entries.find(({ tag }) => tag.endsWith("_kernel_outbox_seq"))
  if (entry === undefined) throw new Error("kernel_outbox_seq fora do journal")
  return entry.tag
}

describe("migration kernel_outbox_seq (integração)", () => {
  let admin: Client
  let client: Client

  beforeAll(async () => {
    admin = new Client({ connectionString: testDatabaseUrl() })
    await admin.connect()
    await admin.query(`CREATE DATABASE ${SCRATCH_DB}`)
    const url = new URL(testDatabaseUrl())
    url.pathname = `/${SCRATCH_DB}`
    client = new Client({ connectionString: url.toString() })
    await client.connect()
  })

  afterAll(async () => {
    await client.end()
    await admin.query(`DROP DATABASE ${SCRATCH_DB}`)
    await admin.end()
  })

  async function apply(tag: string): Promise<void> {
    for (const statement of statementsOf(tag)) await client.query(statement)
  }

  async function insert(eventId: string, occurredAt: string): Promise<void> {
    await client.query(
      `INSERT INTO _kernel.outbox
         (event_id, event_name, event_version, aggregate_id, aggregate_type,
          payload, correlation_id, occurred_at)
       VALUES ($1, 'x', 1, 'a', 't', '{}', 'c', $2)`,
      [eventId, occurredAt]
    )
  }

  it("numera as linhas existentes por occurred_at e a próxima vem depois", async () => {
    await apply("0000_kernel_baseline")
    await apply("0001_kernel_outbox_notify")
    await insert("third", "2026-01-03T00:00:00Z")
    await insert("first", "2026-01-01T00:00:00Z")
    await insert("second", "2026-01-02T00:00:00Z")

    await client.query("BEGIN")
    await apply(seqTag())
    await client.query("COMMIT")
    await insert("new", "2026-01-01T00:00:00Z")

    const { rows } = await client.query<{ event_id: string }>(
      "SELECT event_id FROM _kernel.outbox ORDER BY seq"
    )
    expect(rows.map((row) => row.event_id)).toEqual([
      "first",
      "second",
      "third",
      "new",
    ])
  })
})
