import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm"

import { loadDotenvForDev } from "../shared/config/load-dotenv"
import {
  createDrizzle,
  createPool,
} from "../shared/infra/database/drizzle.provider"
import { outbox, outboxDead } from "../shared/kernel/outbox/outbox.table"

import * as schema from "./schema"

import type { DrizzleDb } from "../shared/infra/database/drizzle.provider"

// Publicar ou dead-letterar redige o payload: um envelope com este marcador não
// carrega mais o dado original, e reenviá-lo entregaria o literal aos handlers.
const NOT_REDACTED = sql`${outbox.payload}::text not like '%"[REDACTED]"%'`

function isRedacted(payload: unknown): boolean {
  return JSON.stringify(payload).includes('"[REDACTED]"')
}

export class RedactedReplayError extends Error {
  constructor(eventId: string) {
    super(
      `evento ${eventId} tem payload redigido: o fluxo dono reemite, não se replaya`
    )
  }
}

/**
 * Reenfileira um evento por event_id. Se ainda está no outbox (vivo), reseta
 * publishedAt/attempts/nextAttemptAt; se já foi dead-lettered, reinsere do
 * outbox_dead. O reprocessamento passa pelo fluxo normal (dispatch + markIfNew
 * do consumer dedupe). Retorna quantas linhas foram reenfileiradas (0 ou 1).
 * Lança `RedactedReplayError` se o payload já foi redigido.
 */
export async function replayByEventId(
  db: DrizzleDb,
  eventId: string
): Promise<number> {
  const [live] = await db
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.eventId, eventId))
    .limit(1)
  if (live && isRedacted(live.payload)) {
    throw new RedactedReplayError(eventId)
  }
  const reset = await db
    .update(outbox)
    .set({
      publishedAt: null,
      attempts: 0,
      lastError: null,
      nextAttemptAt: new Date(),
    })
    .where(eq(outbox.eventId, eventId))
    .returning({ eventId: outbox.eventId })
  if (reset.length > 0) {
    return reset.length
  }

  const dead = await db
    .select()
    .from(outboxDead)
    .where(eq(outboxDead.eventId, eventId))
    .limit(1)
  const [row] = dead
  if (row === undefined) {
    return 0
  }
  if (isRedacted(row.payload)) {
    throw new RedactedReplayError(eventId)
  }

  await db
    .insert(outbox)
    .values({
      eventId: row.eventId,
      eventName: row.eventName,
      eventVersion: row.eventVersion,
      aggregateId: row.aggregateId,
      aggregateType: row.aggregateType,
      payload: row.payload,
      correlationId: row.correlationId,
      causationId: row.causationId,
      tenantId: row.tenantId,
      traceparent: row.traceparent,
      occurredAt: row.occurredAt,
      attempts: 0,
      nextAttemptAt: new Date(),
    })
    .onConflictDoNothing()
  await db.delete(outboxDead).where(eq(outboxDead.eventId, eventId))
  return 1
}

/** Reenfileira os eventos publicados com occurred_at >= `since`, pulando os de payload redigido. */
export async function replaySince(db: DrizzleDb, since: Date): Promise<number> {
  const reset = await db
    .update(outbox)
    .set({
      publishedAt: null,
      attempts: 0,
      lastError: null,
      nextAttemptAt: new Date(),
    })
    .where(
      and(
        gte(outbox.occurredAt, since),
        isNotNull(outbox.publishedAt),
        NOT_REDACTED
      )
    )
    .returning({ eventId: outbox.eventId })
  return reset.length
}

const NOT_REDACTED_DEAD = sql`${outboxDead.payload}::text not like '%"[REDACTED]"%'`

/**
 * Reenfileira em bloco os dead letters com dead_lettered_at >= `since`
 * (reinsere no outbox com attempts=0 e remove do outbox_dead, na mesma tx),
 * pulando os de payload redigido. Retorna quantos voltaram à fila.
 */
export async function replayDeadSince(
  db: DrizzleDb,
  since: Date
): Promise<number> {
  return db.transaction(async (tx) => {
    const dead = await tx
      .select()
      .from(outboxDead)
      .where(and(gte(outboxDead.deadLetteredAt, since), NOT_REDACTED_DEAD))
      .for("update")
    if (dead.length === 0) {
      return 0
    }
    await tx
      .insert(outbox)
      .values(
        dead.map((row) => ({
          eventId: row.eventId,
          eventName: row.eventName,
          eventVersion: row.eventVersion,
          aggregateId: row.aggregateId,
          aggregateType: row.aggregateType,
          payload: row.payload,
          correlationId: row.correlationId,
          causationId: row.causationId,
          tenantId: row.tenantId,
          traceparent: row.traceparent,
          occurredAt: row.occurredAt,
          attempts: 0,
        }))
      )
      .onConflictDoNothing()
    await tx.delete(outboxDead).where(
      inArray(
        outboxDead.eventId,
        dead.map((row) => row.eventId)
      )
    )
    return dead.length
  })
}

function parseArg(name: string): string | null {
  const prefix = `--${name}=`
  const arg = process.argv.find((a) => a.startsWith(prefix))
  return arg ? arg.slice(prefix.length) : null
}

async function main(): Promise<void> {
  loadDotenvForDev()
  const pool = createPool()
  try {
    const db = createDrizzle(pool, schema)
    const eventId = parseArg("event-id")
    const since = parseArg("since")
    const deadSince = parseArg("dead-since")

    if (eventId) {
      const n = await replayByEventId(db, eventId)
      console.info(`[outbox:replay] event-id=${eventId}: ${n} reenfileirado(s)`)
    } else if (since) {
      const n = await replaySince(db, new Date(since))
      console.info(`[outbox:replay] since=${since}: ${n} reenfileirado(s)`)
    } else if (deadSince) {
      const n = await replayDeadSince(db, new Date(deadSince))
      console.info(
        `[outbox:replay] dead-since=${deadSince}: ${n} reenfileirado(s)`
      )
    } else {
      console.error(
        "uso: outbox:replay --event-id=<id> | --since=<ISO> | --dead-since=<ISO>"
      )
      process.exitCode = 1
    }
  } finally {
    await pool.end()
  }
}

// Só executa quando rodado direto (node dist/db/outbox-replay ou ts-node), não quando importado por teste.
if (require.main === module) {
  void main().catch((err: unknown) => {
    console.error(
      `[outbox:replay] falhou: ${err instanceof Error ? err.message : String(err)}`
    )
    process.exitCode = 1
  })
}
