import {
  Inject,
  Injectable,
  Optional,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common"
import {
  EventEmitter2,
  EventEmitterReadinessWatcher,
} from "@nestjs/event-emitter"
import { Interval } from "@nestjs/schedule"
import { metrics, SpanStatusCode, trace } from "@opentelemetry/api"
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  sql,
} from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"

import { env } from "../../config/env"
import { DedicatedClientFactory } from "../../infra/database/dedicated-client.factory"
import { DRIZZLE, type DrizzleDb } from "../../infra/database/drizzle.provider"
import { ManagedDedicatedClient } from "../../infra/database/managed-dedicated-client"
import { buildEventContextStore } from "../context/event-context"
import { RequestContext } from "../context/request-context"
import { safeErrorMessage, safeException } from "../errors/sanitize-error"
import { drainWithin, SHUTDOWN_DRAIN_MS } from "../lifecycle/bounded-drain"
import { type AppLogger, LoggerFactory } from "../logging/logger.factory"
import { redactSensitive } from "../redaction/sensitive-keys"
import { MaintenanceJob } from "../scheduling/maintenance-job.decorator"
import { remoteSpanContextFromTraceparent } from "../tracing/event-trace-propagation"
import { TransactionManager } from "../transactional/transaction-manager"

import { DEFAULT_MAX_ATTEMPTS } from "./outbox.config"
import { outbox, outboxDead, type OutboxRow } from "./outbox.table"
import { processedEvents } from "./processed-events.table"

import type { EventEnvelope } from "../events/domain-event.base"
import type { Client } from "pg"

const tracer = trace.getTracer("outbox")

const POLL_INTERVAL_MS = 2000
const BATCH_SIZE = 20
// Default do orçamento de retry (`OUTBOX_MAX_ATTEMPTS` sobrescreve); ver outbox.config.ts.
export const MAX_ATTEMPTS = DEFAULT_MAX_ATTEMPTS
const NOTIFY_CHANNEL = "outbox_new"
// Janela de lease: tempo que uma linha claimada fica reservada antes de outro
// worker poder re-claimá-la. Maior que o handler mais lento esperado. Renovada
// por linha, no relógio do Postgres, imediatamente antes de cada handler.
const LEASE_SECONDS = 60

function pgNowPlus(seconds: number) {
  return sql`now() + make_interval(secs => ${seconds})`
}

// Token de lease = o próprio `next_attempt_at` da linha, em segundos-epoch
// textuais (µs preservados; independe do fuso da sessão). Cada claim/renovação
// grava um valor novo no relógio do Postgres, então um worker atrasado — cuja
// lease expirou e a linha foi re-claimada — carrega um token velho e seus
// UPDATE/DELETE não casam.
const LEASE_TOKEN = sql<string>`extract(epoch from ${outbox.nextAttemptAt})::text`

function holdsLease(eventId: string, token: string) {
  return and(
    eq(outbox.eventId, eventId),
    isNull(outbox.publishedAt),
    sql`${LEASE_TOKEN} = ${token}`
  )
}

// Linha pendente mais antiga do mesmo aggregate: enquanto existir (em backoff ou
// em voo noutra réplica), as seguintes não são claimáveis.
const earlier = alias(outbox, "earlier")

type ClaimedRow = { row: OutboxRow; token: string }

export class OutboxHandlerTimeoutError extends Error {
  constructor(eventName: string, timeoutMs: number) {
    super(`handler de ${eventName} excedeu ${timeoutMs}ms`)
  }
}
// Retenção: apaga linhas publicadas há mais de N dias (a fila não cresce sem
// limite). Replay continua possível pela CLI (reset ou reinsert do dead).
const RETENTION_DAYS = 30

function maxAttempts(): number {
  return env().OUTBOX_MAX_ATTEMPTS
}

function backoffMs(attempts: number): number {
  // min(2^attempts s, 1h) + jitter(0..30s)
  const base = Math.min(2 ** attempts * 1000, 3_600_000)
  const jitter = Math.floor(Math.random() * 30_000)
  return base + jitter
}

@Injectable()
export class OutboxDispatcher
  implements
    OnApplicationBootstrap,
    BeforeApplicationShutdown,
    OnApplicationShutdown
{
  private readonly log: AppLogger
  private running = false
  // NOTIFY/poll que chega com um dispatch em voo: o loop roda mais uma volta
  // em vez de descartar o aviso (a linha esperaria o próximo poll de 2s).
  private rewake = false
  private ready = false
  private stopped = false
  private inflight: Promise<void> | null = null
  private readonly listenClient: ManagedDedicatedClient

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    dedicatedClients: DedicatedClientFactory,
    private readonly emitter: EventEmitter2,
    private readonly ctx: RequestContext,
    private readonly txm: TransactionManager,
    loggerFactory: LoggerFactory,
    @Optional() private readonly readiness?: EventEmitterReadinessWatcher
  ) {
    this.log = loggerFactory.forModule("OutboxDispatcher")
    this.listenClient = new ManagedDedicatedClient(
      dedicatedClients,
      "outbox-listen",
      (client) => this.onListenReady(client),
      this.log
    )
  }

  // O dispatch só começa depois que os listeners estão registrados: o
  // EventSubscribersLoader os registra no onApplicationBootstrap dele, e um
  // dispatch antes disso veria zero listeners e queimaria tentativas. Sem o
  // watcher (unit/int sem Nest) não há o que esperar. A espera não bloqueia o
  // hook — o loader pode estar num módulo que roda depois deste.
  async onApplicationBootstrap(): Promise<void> {
    this.observeDeadLetters()
    if (this.readiness === undefined) {
      await this.start()
      return
    }
    void this.readiness
      .waitUntilReady()
      .then(() => this.start())
      .catch((err: unknown) => {
        this.log.error("outbox.start_failed", { err })
      })
  }

  private async start(): Promise<void> {
    this.ready = true
    const listening = this.ensureListening()
    void this.dispatchPending()
    await listening
  }

  private observeDeadLetters(): void {
    const gauge = metrics
      .getMeter("outbox")
      .createObservableGauge("outbox.dead_letters", {
        description: "Eventos em outbox_dead (dead-letter ainda sem replay)",
      })
    gauge.addCallback(async (result) => {
      try {
        const [row] = await this.db.select({ n: count() }).from(outboxDead)
        result.observe(row?.n ?? 0)
      } catch (err) {
        this.log.warn("outbox.dead_count_failed", { err })
      }
    })
  }

  // beforeApplicationShutdown roda antes de qualquer onApplicationShutdown, logo
  // antes do pool fechar — elimina a corrida @Interval × pool.end. O drain tem
  // prazo: handler travado não pendura o shutdown até o SIGKILL.
  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true
    if (this.inflight && !(await drainWithin(this.inflight))) {
      this.log.warn("outbox.drain_timeout", { timeoutMs: SHUTDOWN_DRAIN_MS })
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.listenClient.end()
  }

  // O timer não dispara antes do bootstrap terminar (listeners registrados).
  @Interval(POLL_INTERVAL_MS)
  async tick(): Promise<void> {
    if (!this.ready) {
      return
    }
    await this.poll()
  }

  async poll(): Promise<void> {
    // O poll é a rede do LISTEN: cobre tanto o NOTIFY perdido quanto a
    // reconexão do canal (ensure() é no-op se o client já está de pé). Em
    // paralelo: um LISTEN pendurado não pode segurar a própria rede.
    await Promise.all([this.ensureListening(), this.dispatchPending()])
  }

  @MaintenanceJob("outbox.purge")
  async purgePublished(): Promise<void> {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000)
    const deleted = await this.txm
      .getExecutor()
      .delete(outbox)
      .where(and(isNotNull(outbox.publishedAt), lt(outbox.publishedAt, cutoff)))
      .returning({ eventId: outbox.eventId })
    this.log.info("outbox.purge", { removed: deleted.length })
  }

  // Mesma retenção do outbox: uma marca mais velha que a janela de replay não
  // tem mais evento para deduplicar.
  @MaintenanceJob("processed-events.purge")
  async purgeProcessedEvents(): Promise<void> {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000)
    const deleted = await this.txm
      .getExecutor()
      .delete(processedEvents)
      .where(lt(processedEvents.processedAt, cutoff))
      .returning({ eventId: processedEvents.eventId })
    this.log.info("processed-events.purge", { removed: deleted.length })
  }

  @MaintenanceJob("outbox-dead.purge")
  async purgeDeadLetters(): Promise<void> {
    const cutoff = new Date(
      Date.now() - env().OUTBOX_DEAD_RETENTION_DAYS * 86_400_000
    )
    const deleted = await this.txm
      .getExecutor()
      .delete(outboxDead)
      .where(lt(outboxDead.deadLetteredAt, cutoff))
      .returning({ eventId: outboxDead.eventId })
    this.log.info("outbox-dead.purge", { removed: deleted.length })
  }

  // Conexão dedicada pode cair (restart do Postgres, blip de rede): o
  // ManagedDedicatedClient descarta sozinho e o próximo ensure() (chamado a
  // cada poll) recria o client e reexecuta este onReady — sem timer próprio.
  private async ensureListening(): Promise<void> {
    try {
      await this.listenClient.ensure()
    } catch (err) {
      this.log.warn("outbox.listen_unavailable", { err })
    }
  }

  private async onListenReady(client: Client): Promise<void> {
    await client.query(`LISTEN ${NOTIFY_CHANNEL}`)
    client.on("notification", () => {
      if (this.ready) {
        void this.dispatchPending()
      }
    })
  }

  // Claim+lease é transacional e curto; handlers e markPublished rodam FORA de
  // tx. At-least-once = lease (nextAttemptAt) + markIfNew do consumer. Envolver
  // tudo numa tx única reteria o lock FOR UPDATE durante o IO de handler (R17)
  // — proibido. Crash entre claim e emit → lease expira → re-claim → markIfNew
  // dedupe. Um wake-up drena: repete batches até um vir vazio (cada batch traz só
  // a cabeça de cada aggregate, então batch curto não significa fila vazia), e um
  // NOTIFY que chega no meio pede mais uma volta (`rewake`) em vez de se perder.
  private async dispatchPending(): Promise<void> {
    if (this.stopped) {
      return
    }
    if (this.running) {
      this.rewake = true
      return
    }
    this.running = true
    this.rewake = false
    this.inflight = this.drain()
    try {
      await this.inflight
    } finally {
      this.inflight = null
      this.running = false
    }
  }

  private async drain(): Promise<void> {
    do {
      let claimed: number
      do {
        claimed = await this.runBatch()
      } while (claimed > 0 && !this.stopped)
    } while (this.consumeRewake() && !this.stopped)
  }

  private consumeRewake(): boolean {
    const pending = this.rewake
    this.rewake = false
    return pending
  }

  /** Um batch (claim + handlers); público para o int-spec provar a ordem de claim. Devolve quantas linhas claimou. */
  async runBatch(): Promise<number> {
    try {
      // Fase 1 (curta, transacional): claima o batch sob FOR UPDATE SKIP LOCKED
      // e marca a lease no mesmo statement; commita em milissegundos.
      const claimed = await this.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(outbox)
          .where(
            and(
              isNull(outbox.publishedAt),
              // now() do PG, não Date do JS: Date trunca pra ms e uma linha
              // inserida no mesmo ms (default now() com µs) ficaria invisível
              // pro claim — o insert commitou antes, logo now() daqui é maior.
              lte(outbox.nextAttemptAt, sql`now()`),
              notExists(
                tx
                  .select({ one: sql`1` })
                  .from(earlier)
                  .where(
                    and(
                      eq(earlier.aggregateType, outbox.aggregateType),
                      eq(earlier.aggregateId, outbox.aggregateId),
                      isNull(earlier.publishedAt),
                      lt(earlier.seq, outbox.seq)
                    )
                  )
              )
            )
          )
          // Mais antigo-devido primeiro: ordenar por aggregate deixaria os de id
          // alto esperando enquanto os de id baixo enchem todo batch.
          .orderBy(asc(outbox.nextAttemptAt), asc(outbox.seq))
          .limit(BATCH_SIZE)
          .for("update", { skipLocked: true })

        if (rows.length === 0) {
          return []
        }
        const leased = await tx
          .update(outbox)
          .set({ nextAttemptAt: pgNowPlus(LEASE_SECONDS) })
          .where(
            inArray(
              outbox.eventId,
              rows.map((r) => r.eventId)
            )
          )
          .returning({ eventId: outbox.eventId, token: LEASE_TOKEN })
        const tokens = new Map(leased.map((l) => [l.eventId, l.token]))
        return rows.flatMap((row): ClaimedRow[] => {
          const token = tokens.get(row.eventId)
          return token === undefined ? [] : [{ row, token }]
        })
      })

      // Fase 2 (fora de tx): emite os handlers e marca published por linha.
      for (const { row, token } of claimed) {
        try {
          const renewed = await this.renewLease(row, token)
          if (renewed !== null) {
            await this.processClaimed(row, renewed)
          }
        } catch (err) {
          this.log.error("outbox.row_failed", {
            eventId: row.eventId,
            correlationId: row.correlationId,
            err,
          })
        }
      }
      return claimed.length
    } catch (err) {
      this.log.error("outbox.dispatch_batch_failed", { err })
      return 0
    }
  }

  // Renova a lease imediatamente antes do handler, no relógio do PG. Zero
  // linhas = a lease do batch expirou e outro worker re-claimou: esta linha já
  // não é nossa.
  private async renewLease(
    row: OutboxRow,
    token: string
  ): Promise<string | null> {
    const [renewed] = await this.db
      .update(outbox)
      .set({ nextAttemptAt: pgNowPlus(LEASE_SECONDS) })
      .where(holdsLease(row.eventId, token))
      .returning({ token: LEASE_TOKEN })
    if (renewed === undefined) {
      this.logLeaseLost(row)
      return null
    }
    return renewed.token
  }

  private logLeaseLost(row: OutboxRow): void {
    this.log.warn("outbox.lease_lost", {
      eventId: row.eventId,
      correlationId: row.correlationId,
    })
  }

  private async processClaimed(row: OutboxRow, token: string): Promise<void> {
    const envelope = row.payload as EventEnvelope
    const listenerCount = this.emitter.listeners(envelope.eventName).length
    if (listenerCount === 0) {
      // Sem handler registrado: NÃO marca published (perderia o evento).
      // Trata como falha transitória — reentra a cada poll até um handler
      // existir ou até o orçamento de tentativas (dead-letter sinaliza
      // consumidor ausente).
      this.log.warn("outbox.no_listeners", {
        eventId: row.eventId,
        correlationId: row.correlationId,
        eventName: row.eventName,
      })
      await this.handleFailure(
        row,
        token,
        new Error(`sem listener registrado para ${envelope.eventName}`)
      )
      return
    }
    try {
      await this.emitBounded(envelope)
      // Publicada, a linha vira arquivo: nenhum segredo do envelope pode
      // sobreviver nela. Sem match, `payload` fica fora do SET — a linha
      // intocada não é reescrita.
      const redacted = redactSensitive(row.payload)
      const published = await this.db
        .update(outbox)
        .set({
          publishedAt: new Date(),
          ...(redacted.changed && { payload: redacted.value }),
        })
        .where(holdsLease(row.eventId, token))
        .returning({ eventId: outbox.eventId })
      if (published.length === 0) {
        // Handler concluiu mas outro worker já detém a linha: ele a publica
        // (o markIfNew do consumer dedupe a segunda entrega).
        this.logLeaseLost(row)
        return
      }
      this.log.info("outbox.dispatched", {
        eventId: row.eventId,
        correlationId: row.correlationId,
        eventName: row.eventName,
        attempts: row.attempts,
        listenerCount,
      })
    } catch (err) {
      await this.handleFailure(row, token, err)
    }
  }

  /**
   * Um handler que nunca resolve prenderia `running` e, com ele, o outbox
   * inteiro da réplica. O prazo o transforma em falha comum (retry/backoff).
   * O handler não é cancelável: continua em background e sua falha tardia só
   * é logada.
   */
  private async emitBounded(envelope: EventEnvelope): Promise<void> {
    const timeoutMs = env().OUTBOX_HANDLER_TIMEOUT_MS
    const state = { timedOut: false }
    let timer: NodeJS.Timeout | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        state.timedOut = true
        reject(new OutboxHandlerTimeoutError(envelope.eventName, timeoutMs))
      }, timeoutMs)
    })
    const run = this.emitWithinTrace(envelope)
    run.catch((err: unknown) => {
      if (state.timedOut) {
        this.log.warn("outbox.late_handler_failure", {
          eventId: envelope.eventId,
          correlationId: envelope.correlationId,
          err,
        })
      }
    })
    try {
      await Promise.race([run, deadline])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Roda os handlers num span de trace NOVO com link ao parent (lido do
   * traceparent do envelope). Cross-process = link, não child — evita span
   * tree gigante e preserva o encadeamento produtor↔consumidor.
   */
  private async emitWithinTrace(envelope: EventEnvelope): Promise<void> {
    const parent = remoteSpanContextFromTraceparent(envelope.traceparent)
    await tracer.startActiveSpan(
      `outbox.handle ${envelope.eventName}`,
      { links: parent ? [{ context: parent }] : [] },
      async (span) => {
        try {
          await this.ctx.run(buildEventContextStore(envelope), () =>
            this.emitter.emitAsync(envelope.eventName, envelope)
          )
        } catch (err) {
          span.recordException(safeException(err))
          span.setStatus({ code: SpanStatusCode.ERROR })
          throw err
        } finally {
          span.end()
        }
      }
    )
  }

  private async handleFailure(
    row: OutboxRow,
    token: string,
    err: unknown
  ): Promise<void> {
    const attempts = row.attempts + 1
    const lastError = safeErrorMessage(err)

    if (attempts >= maxAttempts()) {
      // Remove e arquiva na mesma tx, ambos sob a lease: um worker atrasado não
      // arquiva uma linha que outro já re-claimou. onConflictDoNothing:
      // replay/corrida não viola a PK; o dead row original (lastError/attempts
      // da 1ª falha) é a verdade e não é sobrescrito.
      const archived = await this.db.transaction(async (tx) => {
        const removed = await tx
          .delete(outbox)
          .where(holdsLease(row.eventId, token))
          .returning({ eventId: outbox.eventId })
        if (removed.length === 0) {
          return false
        }
        await tx
          .insert(outboxDead)
          .values({
            eventId: row.eventId,
            eventName: row.eventName,
            eventVersion: row.eventVersion,
            aggregateId: row.aggregateId,
            aggregateType: row.aggregateType,
            // Dead letter é o arquivo mais longevo da fila: o envelope inteiro é
            // varrido (o payload de domínio aninha em payload.payload).
            payload: redactSensitive(row.payload).value,
            correlationId: row.correlationId,
            causationId: row.causationId,
            tenantId: row.tenantId,
            traceparent: row.traceparent,
            occurredAt: row.occurredAt,
            attempts,
            lastError,
          })
          .onConflictDoNothing()
        return true
      })
      if (!archived) {
        this.logLeaseLost(row)
        return
      }
      this.log.error("outbox.dead_lettered", {
        eventId: row.eventId,
        correlationId: row.correlationId,
        attempts,
        err,
      })
      return
    }

    const retried = await this.db
      .update(outbox)
      .set({
        attempts,
        lastError,
        nextAttemptAt: pgNowPlus(backoffMs(attempts) / 1000),
      })
      .where(holdsLease(row.eventId, token))
      .returning({ eventId: outbox.eventId })
    if (retried.length === 0) {
      this.logLeaseLost(row)
      return
    }
    this.log.warn("outbox.dispatch_failed", {
      eventId: row.eventId,
      correlationId: row.correlationId,
      attempts,
      err,
    })
  }
}
