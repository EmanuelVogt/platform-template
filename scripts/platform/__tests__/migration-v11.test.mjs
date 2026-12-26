import assert from "node:assert/strict"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"

import { run } from "../migrations/v11.0.0.mjs"

const SHIPPED_SQL = "-- shipped backfill"
const OWN_SNAPSHOT = '{"id":"product"}'
const KERNEL = ["0000_kernel_baseline", "0001_kernel_outbox_notify"]
const FUTURE = 9_000_000_000_000

function journalOf(tags, when = (idx) => idx + 1) {
  const entries = tags.map((tag, idx) => ({ idx, when: when(idx), tag }))
  return `${JSON.stringify({ entries }, null, 2)}\n`
}

const seqSnapshot = JSON.stringify({
  tables: { "_kernel.outbox": { columns: { seq: {} } } },
})

// Estado logo depois do `copier update`: HEAD tem a cadeia do produto; a árvore
// tem o SQL recebido e, com módulo instalado, o journal e o snapshot em conflito.
function child(t, { headTags, conflicted = true, when, generatedSql }) {
  const cwd = mkdtempSync(path.join(tmpdir(), "migration-v11-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const dir = path.join(cwd, "apps/api/drizzle/migrations")
  mkdirSync(path.join(dir, "meta"), { recursive: true })
  const at = (file) => path.join(dir, file)
  const headJournal = journalOf(headTags, when)
  writeFileSync(at("0002_kernel_outbox_seq.sql"), SHIPPED_SQL)
  writeFileSync(
    at("meta/_journal.json"),
    conflicted
      ? `<<<<<<< before\n${headJournal}`
      : journalOf([...headTags, "0002_kernel_outbox_seq"])
  )
  writeFileSync(
    at("meta/0002_snapshot.json"),
    conflicted ? "<<<<<<< before" : seqSnapshot
  )

  const calls = []
  const exec = (command, args) => {
    calls.push(command)
    if (command === "git") {
      const file = args[1].split("/migrations/")[1]
      if (file === "meta/_journal.json") {
        return { status: 0, stdout: headJournal, stderr: "" }
      }
      return headTags.length > 2
        ? { status: 0, stdout: OWN_SNAPSHOT, stderr: "" }
        : { status: 128, stdout: "", stderr: "" }
    }
    const journal = JSON.parse(readFileSync(at("meta/_journal.json"), "utf8"))
    const idx = journal.entries.length
    const prefix = String(idx).padStart(4, "0")
    const tag = `${prefix}_kernel_outbox_seq`
    journal.entries.push({ idx, when: 100, tag })
    writeFileSync(at("meta/_journal.json"), JSON.stringify(journal))
    writeFileSync(
      at(`${tag}.sql`),
      generatedSql ?? 'ALTER TABLE "_kernel"."outbox" ADD COLUMN "seq" bigint;'
    )
    writeFileSync(at(`meta/${prefix}_snapshot.json`), seqSnapshot)
    return { status: 0, stdout: "", stderr: "" }
  }
  return {
    at,
    calls,
    headJournal,
    read: (file) => readFileSync(at(file), "utf8"),
    migrate: () => run({ cwd, log: () => {}, exec }),
  }
}

const WITH_MODULE = [...KERNEL, "0002_tag_baseline", "1000_bookings"]

test("with a module installed, the migration moves to the end of the product's chain", async (t) => {
  const c = child(t, { headTags: WITH_MODULE })
  await c.migrate()

  const { entries } = JSON.parse(c.read("meta/_journal.json"))
  assert.deepEqual(
    entries.map((entry) => entry.tag),
    [...WITH_MODULE, "0004_kernel_outbox_seq"]
  )
  assert.equal(c.read("0004_kernel_outbox_seq.sql"), SHIPPED_SQL)
  assert.equal(c.read("meta/0002_snapshot.json"), OWN_SNAPSHOT)
  assert.equal(existsSync(c.at("0002_kernel_outbox_seq.sql")), false)
})

test("a second run changes nothing", async (t) => {
  const c = child(t, { headTags: WITH_MODULE })
  await c.migrate()
  const settled = c.read("meta/_journal.json")
  c.calls.length = 0
  await c.migrate()
  assert.equal(c.read("meta/_journal.json"), settled)
  assert.equal(c.calls.includes("pnpm"), false)
})

test("a kernel-only product, where copier merged cleanly, is left alone", async (t) => {
  const c = child(t, { headTags: KERNEL, conflicted: false })
  await c.migrate()
  assert.equal(c.calls.includes("pnpm"), false)
  assert.equal(c.read("0002_kernel_outbox_seq.sql"), SHIPPED_SQL)
})

test("`when` stays above a journal re-stamped into the future", async (t) => {
  const c = child(t, { headTags: WITH_MODULE, when: (idx) => FUTURE + idx })
  await c.migrate()
  const { entries } = JSON.parse(c.read("meta/_journal.json"))
  assert.ok(entries.at(-1).when > entries.at(-2).when)
})

test("a pending product schema change is refused and leaves no half migration", async (t) => {
  const c = child(t, {
    headTags: WITH_MODULE,
    generatedSql: 'CREATE TABLE "booking"."bookings" ("id" text);',
  })
  await assert.rejects(c.migrate(), /mudança sem migration.*bookings/s)
  assert.equal(c.read("meta/_journal.json"), c.headJournal)
  assert.equal(existsSync(c.at("0004_kernel_outbox_seq.sql")), false)
  assert.equal(c.read("0002_kernel_outbox_seq.sql"), SHIPPED_SQL)
})
