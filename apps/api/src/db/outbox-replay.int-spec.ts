import { asc, eq, isNull } from "drizzle-orm"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

import { outbox, outboxDead } from "../shared/kernel/outbox/outbox.table"
import {
  createTestDb,
  createTestPool,
  truncateKernel,
} from "../shared/test/int/db"

import {
  RedactedReplayError,
  replayByEventId,
  replayDeadSince,
  replaySince,
  runReplay,
} from "./outbox-replay"

import type { DrizzleDb } from "../shared/infra/database/drizzle.provider"
import type { Pool } from "pg"

function envelope(eventId: string) {
  return {
    eventName: "x.event",
    eventId,
    correlationId: "c",
    causationId: null,
    tenantId: null,
    traceparent: null,
    payload: {},
  }
}

describe("outbox-replay (integração)", () => {
  let pool: Pool
  let db: DrizzleDb

  beforeAll(() => {
    pool = createTestPool()
    db = createTestDb(pool)
  })

  afterAll(async () => {
    await pool.end()
  })

  beforeEach(async () => {
    await truncateKernel(pool)
  })

  it("replayByEventId reseta uma linha publicada", async () => {
    await db.insert(outbox).values({
      eventId: "r-1",
      eventName: "x.event",
      eventVersion: 1,
      aggregateId: "a",
      aggregateType: "t",
      payload: envelope("r-1"),
      correlationId: "c",
      occurredAt: new Date(),
      publishedAt: new Date(),
      attempts: 3,
    })

    expect(await replayByEventId(db, "r-1")).toBe(1)

    const rows = await db.select().from(outbox).where(eq(outbox.eventId, "r-1"))
    expect(rows[0]?.publishedAt).toBeNull()
    expect(rows[0]?.attempts).toBe(0)
  })

  it("replayByEventId recusa dead letter com payload redigido", async () => {
    await db.insert(outboxDead).values({
      eventId: "d-1",
      eventName: "x.event",
      eventVersion: 1,
      aggregateId: "a",
      aggregateType: "t",
      payload: { ...envelope("d-1"), payload: { link: "[REDACTED]" } },
      correlationId: "c",
      occurredAt: new Date(),
      attempts: 8,
      lastError: "explodiu",
    })

    await expect(replayByEventId(db, "d-1")).rejects.toBeInstanceOf(
      RedactedReplayError
    )

    const dead = await db
      .select()
      .from(outboxDead)
      .where(eq(outboxDead.eventId, "d-1"))
    expect(dead).toHaveLength(1)
  })

  it("replayByEventId retorna 0 para id inexistente", async () => {
    expect(await replayByEventId(db, "nope")).toBe(0)
  })

  it("replaySince pula eventos de payload redigido", async () => {
    const base = {
      eventName: "x.event",
      eventVersion: 1,
      aggregateId: "a",
      aggregateType: "t",
      correlationId: "c",
      occurredAt: new Date(),
      publishedAt: new Date(),
    }
    await db.insert(outbox).values([
      { ...base, eventId: "p-ok", payload: envelope("p-ok") },
      {
        ...base,
        eventId: "p-red",
        payload: { ...envelope("p-red"), payload: { token: "[REDACTED]" } },
      },
    ])

    expect(await replaySince(db, new Date("2020-01-01"))).toBe(1)

    const red = await db
      .select()
      .from(outbox)
      .where(eq(outbox.eventId, "p-red"))
    expect(red[0]?.publishedAt).not.toBeNull()
  })

  it("replaySince reseta só os publicados desde a data", async () => {
    const cutoff = new Date("2026-01-01T00:00:00.000Z")
    const mk = (eventId: string, occurredAt: Date) =>
      db.insert(outbox).values({
        eventId,
        eventName: "x.event",
        eventVersion: 1,
        aggregateId: "a",
        aggregateType: "t",
        payload: envelope(eventId),
        correlationId: "c",
        occurredAt,
        publishedAt: new Date(),
      })
    await mk("s-old", new Date("2025-12-01T00:00:00.000Z"))
    await mk("s-new", new Date("2026-02-01T00:00:00.000Z"))

    expect(await replaySince(db, cutoff)).toBe(1)

    const sNew = await db
      .select()
      .from(outbox)
      .where(eq(outbox.eventId, "s-new"))
    expect(sNew[0]?.publishedAt).toBeNull()
    const sOld = await db
      .select()
      .from(outbox)
      .where(eq(outbox.eventId, "s-old"))
    expect(sOld[0]?.publishedAt).not.toBeNull()
  })
  it("replayDeadSince reenfileira em bloco os dead letters desde a data e pula os redigidos", async () => {
    const base = {
      eventName: "x.event",
      eventVersion: 1,
      aggregateId: "a",
      aggregateType: "t",
      correlationId: "c",
      occurredAt: new Date(),
      attempts: 14,
      lastError: "explodiu",
    }
    await db.insert(outboxDead).values([
      {
        ...base,
        eventId: "dd-old",
        payload: envelope("dd-old"),
        deadLetteredAt: new Date("2025-01-01T00:00:00.000Z"),
      },
      { ...base, eventId: "dd-1", payload: envelope("dd-1") },
      { ...base, eventId: "dd-2", payload: envelope("dd-2") },
      {
        ...base,
        eventId: "dd-red",
        payload: { ...envelope("dd-red"), payload: { token: "[REDACTED]" } },
      },
    ])

    expect(await replayDeadSince(db, new Date("2026-01-01"))).toBe(2)

    const live = (await db.select().from(outbox)).map((r) => r.eventId).sort()
    expect(live).toEqual(["dd-1", "dd-2"])
    const dead = (await db.select().from(outboxDead))
      .map((r) => r.eventId)
      .sort()
    expect(dead).toEqual(["dd-old", "dd-red"])
  })
  it("replayDeadSince devolve à fila na ordem em que os eventos ocorreram", async () => {
    const dead = (eventId: string, occurredAt: string) => ({
      eventId,
      eventName: "x.event",
      eventVersion: 1,
      aggregateId: "a",
      aggregateType: "t",
      payload: envelope(eventId),
      correlationId: "c",
      occurredAt: new Date(occurredAt),
      attempts: 14,
    })
    await db
      .insert(outboxDead)
      .values([
        dead("late", "2026-01-03T00:00:00Z"),
        dead("early", "2026-01-01T00:00:00Z"),
        dead("mid", "2026-01-02T00:00:00Z"),
      ])

    await replayDeadSince(db, new Date("2026-01-01"))

    const rows = await db.select().from(outbox).orderBy(asc(outbox.seq))
    expect(rows.map((r) => r.eventId)).toEqual(["early", "mid", "late"])
  })

  describe("runReplay (argumentos da CLI)", () => {
    let printed: string[]

    beforeEach(async () => {
      printed = []
      for (const method of ["info", "error"] as const) {
        vi.spyOn(console, method).mockImplementation((line: string) => {
          printed.push(line)
        })
      }
      const row = {
        eventName: "x.event",
        eventVersion: 1,
        aggregateId: "a",
        aggregateType: "t",
        correlationId: "c",
        occurredAt: new Date("2026-02-01T00:00:00Z"),
        attempts: 3,
      }
      await db.insert(outbox).values({
        ...row,
        eventId: "cli-live",
        payload: envelope("cli-live"),
        publishedAt: new Date(),
      })
      await db
        .insert(outboxDead)
        .values({ ...row, eventId: "cli-dead", payload: envelope("cli-dead") })
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    async function pendingIds(): Promise<string[]> {
      const rows = await db
        .select()
        .from(outbox)
        .where(isNull(outbox.publishedAt))
      return rows.map((r) => r.eventId)
    }

    it.each([
      { arg: "--event-id=cli-live", requeued: ["cli-live"] },
      { arg: "--since=2026-01-01", requeued: ["cli-live"] },
      { arg: "--dead-since=2026-01-01", requeued: ["cli-dead"] },
    ])("$arg reenfileira $requeued", async ({ arg, requeued }) => {
      expect(await runReplay(db, ["node", "outbox-replay", arg])).toBe(0)
      expect(await pendingIds()).toEqual(requeued)
      expect(printed.join()).toContain("1 reenfileirado(s)")
    })

    it("event-id de dead letter volta à fila e sai do outbox_dead", async () => {
      expect(await runReplay(db, ["--event-id=cli-dead"])).toBe(0)
      expect(await pendingIds()).toEqual(["cli-dead"])
      expect(await db.select().from(outboxDead)).toEqual([])
    })

    it("event-id desconhecido reenfileira zero", async () => {
      expect(await runReplay(db, ["--event-id=nope"])).toBe(0)
      expect(await pendingIds()).toEqual([])
      expect(printed.join()).toContain("0 reenfileirado(s)")
    })

    it("event-id publicado e já redigido é recusado", async () => {
      await db
        .update(outbox)
        .set({ payload: { ...envelope("cli-live"), link: "[REDACTED]" } })
        .where(eq(outbox.eventId, "cli-live"))
      await expect(
        runReplay(db, ["--event-id=cli-live"])
      ).rejects.toBeInstanceOf(RedactedReplayError)
    })

    it("sem argumento mostra o uso, sai com 1 e não toca na fila", async () => {
      expect(await runReplay(db, ["node", "outbox-replay"])).toBe(1)
      expect(await pendingIds()).toEqual([])
      expect(printed.join()).toContain("uso:")
    })
  })
})
