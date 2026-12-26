---
name: backend-architecture
description: Backend handbook for apps/api: module anatomy, layer boundaries, HTTP edge, transactions, outbox, conformance specs, Golden Rules. Use when writing or reviewing apps/api code or deciding where backend logic belongs.
---

# Backend architecture

Quick-read handbook of `apps/api`, a modular monolith with spec-verified boundaries: each concept, the rules it implies
and the spec that enforces it. See [`code-quality`](../code-quality/SKILL.md), [`testing`](../testing/SKILL.md),
[`domain-modeling`](../domain-modeling/ADR-FORMAT.md), [`catalog.md`](../../../docs/catalog/catalog.md) and [`frontend-architecture`](../frontend-architecture/SKILL.md). The template ships
**only the kernel**; business modules are catalog entries installed into the product.

## Source layout, kernel and boot

Three regimes share `src/`: the **Nest runtime** (`modules/`, `shared/`, `docs/`); **CLI scripts** (`db/`,
`openapi/export-openapi.ts`) outside the module graph; and the **conformance specs**. `platform-modules.ts` and
`db/platform-schema.ts` are **generated** by `pnpm platform module`, never edited by hand; `docs/` mounts `/docs`
(Scalar) with no auth and no module dependency. Module anatomy (a folder exists only with content):

```
modules/<entry>/   <entry>.module.ts (exports facades only) · <entry>.config.ts (Zod env schema)
  api/             controllers/<action>.controller.ts · contracts/<resource>.contract.ts · guards/ · decorators/
                   facades/<operation>.facade.ts · events/<event-name>.event.ts                ← public surface
  application/     use-cases/<action>/{<action>.use-case,types}.ts · views.ts · services/ · require-*.ts · jobs/<name>.job.ts
                   event-handlers/{external,internal}/<event-name>.handler.ts
  domain/          entities/<resource>.entity.ts · ports/<resource>.repository.ts (+ token) · value-objects/ · engine/ · errors.ts
  infrastructure/  repositories/drizzle-<resource>.repository.ts (+ mapper) · tables/<module>.schema.ts · <resource>.table.ts · events/ · <adapter>/
```

- Non-repository ports are `<x>.port.ts` (composed readers `<x>.reader.ts`); the repository port has no suffix. Root
  files of `application/` are orchestration guards (ask a neighbour's facade, throw a domain error) and `require-*`
  helpers. Pure rule without IO → `domain/`; reusable `@Injectable` → `services/`; a helper private to one use case
  stays in its folder. A cycle between Nest modules → a leaf module both import (open-host service), never `forwardRef`.
- `shared/kernel/` (one folder per concern: context, access, decorators, transactional, outbox, idempotency, scheduling, errors,
  events, logging, tracing, listing, clock…) is aggregated by `shared-kernel.module.ts`: `@Global`, imported **only**
  by `AppModule`; a module never imports a kernel module, providers arrive through the container. Health and
  Database mount directly in `AppModule` (Database takes the aggregated schema the kernel must not import).
  `shared/infra/`: the pool (`DRIZZLE`/`PG_POOL` are **private to the kernel** — a module reaches the database only
  through `TransactionManager`), `DedicatedClientFactory` (clients outside the pool), Redis — optional: without
  `REDIS_URL`, `REDIS_CLIENT` is `null` and `RATE_LIMITER` is the per-instance window; with it, an outage falls back to
  that window.
- **Kernel ports** exist only where an entry needs what another implements and an import would create a cycle: token +
  interface next to the concept, never a `ports/` tree; any other edge is `dependsOn` in `module.json`. Shipped:
  **access policy** (no provider → every non-public route is 403 `access-policy-missing`), **profile-image store** (no
  provider → those operations degrade), **audit-trail purger** (no provider → no-op).
- **Boot**: `tracing.bootstrap.ts`, the first import of `main.ts`, validates the env (fail-fast) and starts OTel before
  `NestFactory`; `main.ts` then wires `/v1` URI versioning (`versioning.ts`, shared with the export), security middleware, `RequestContext` and `/docs`. The Zod
  pipe (strict: a `@Body/@Query/@Param` typed with anything but a Zod DTO answers 500, never passes unvalidated), log and idempotency interceptors and the problem-details filter are `AppModule` providers; `AccessGuard` ships
  with the kernel; every `<module>.config.ts` is validated at boot.

## Layers and boundaries

| Layer             | Knows                                                                 | Does not know                                        |
| ----------------- | --------------------------------------------------------------------- | ---------------------------------------------------- |
| `api/`            | application, contracts, `domain/ports` (types, tokens), domain errors | `domain/entities`, infrastructure                    |
| `application/`    | domain, ports, contracts (types via `z.infer`)                        | infrastructure (except own `infrastructure/events/`) |
| `domain/`         | its own `domain/` + `shared/kernel`                                   | everything else                                      |
| `infrastructure/` | domain, ports (implements them)                                       | own application and api                              |

`shared/*` is reachable from any layer and is the only thing outside `modules/` a module reaches (never `db/schema`,
`app.module`, a kernel `*.module.ts` other than the opt-in `RateLimitModule`); `domain/` reaches only `shared/kernel` (no
`*.module.ts`) plus `node:*` and `ulid`. `api/` never reaches `domain/entities`. A production file lives in one of the four layers, in a
`seeds/` script folder, or is `<module>.module.ts` / `<module>.config.ts` (which re-exports nothing). Across modules the only legal targets
are the other module's `api/facades/`, `api/events/` and `*.module.ts`. **The table is executable**:
`module-boundaries.spec.ts` resolves every production import and fails any other crossing. It also keeps the
kernel/product split — **RULE A**: `shared/**` never imports `modules/**`, type imports included; **RULE C**: no
catalog-entry vocabulary (a closed token list) survives in the template shell (`shared/**`, `app.module.ts`,
`db/schema.ts`, the platform-owned web paths: `app/`/`_app/` minus the product slots, `shared/{config,lib,store,test}`
and the template-shipped `home`/`error`/`not-found` pages — never the product's `pages/`, `shared/ui` or
`product-routes.tsx`), in code, comment or string. The kernel learns about the product only by
a composition-root slot (the `DatabaseModule.forRoot` schema), a kernel port or the request context's extension bag.

## HTTP edge

- **Controller.** No module controller declares a version. `operationId` is the **public contract name** Kubb keys on:
  camelCase of the action from the file name, no prefix or version — changing it is a deliberate break on the front.
  One tag per module, lowercase plural. Internal routes leave the document via `@ApiExcludeEndpoint`.
- **Authorization.** Every route declares exactly one access mode, read by `AccessGuard`: `@Public`; `@Authenticated`
  or `@SelfService` (session, no permission); `@OptionalAuth` (the use case's ACL decides); `@RequirePermission(key)`;
  `@RequireAnyPermission(keys)`. `@MachineToMachine` only opts out of CSRF, paired with `@Public` and a token guard.
  Fail-closed: no declaration → authenticated, no policy provider → 403; `authz-coverage` fails an undeclared route.
  Session (cookie, not JWT), CSRF, the rate-limit guard and the permission catalog live in the policy-providing entry.
- **Idempotency.** `Idempotency-Key` is optional (absent → no dedupe; a domain constraint guards duplicates) and the
  **only** header accepted as caller input: the same key and payload replay the stored response, a reused key with a
  different payload is rejected, a stored server failure (5xx, 429) is retryable, and so is an `in_progress` row orphaned by a crash (reclaimed once older than the server `requestTimeout` plus 5 minutes, which is the ceiling for one request). A stored client error (4xx other than 429) is **replayed**, not retried: the same key and payload return the same problem document (the one `ProblemDetailsFilter` rendered, `errors` included) until the TTL expires, so a caller that fixes the cause (a missing prerequisite, a state that changed) must send a **new** key. A failed snapshot write after the handler committed never downgrades the key to `failed` (a retry would repeat the effect): the response is returned and the row stays `in_progress` until the staleness window. Never on GET or a pure-overwrite PUT.
- **Contract.** Schemas in `api/contracts/` yield DTOs (`createZodDto`) and use-case types (`z.infer`). One document
  (`openapi-config.ts`) serves `/docs` and the export; `@Public` routes get `security: []`. Transport headers
  (`Origin`, `X-CSRF-Token`, `X-Correlation-Id`) are **never** operation parameters — the api-client interceptor adds
  them. Pipeline: edit schema → `pnpm contract` (root `openapi.json` + Kubb client) → `turbo typecheck` with the web;
  CI fails on an uncommitted `openapi.json`. A contract change breaks on the **front**, never in the api.
- **Errors (RFC 7807).** A custom error extends the kernel `DomainError` (`title`/`detail` in the product locale, opt-in
  `retryAfterSeconds` and extension members). `type` is `<base>/<module>/<english-slug>`, the kernel host in one place (`problem-type.ts`); the module's `TYPE_BASE` **is
  its folder name** (`error-namespace`); 403 has a single kernel home. `ProblemDetailsFilter` renders every
  error as `application/problem+json` with `correlationId`, `instance` without query string, `Retry-After` on 429/503,
  and never a stack, SQL or path. The front matches `type` by slug — the slug is contract.

## Use cases, transactions and persistence

- A use case is `@UseCase`, plus `@Transactional` (mutates), `@ReadOnly` (reads) or `@NonTransactional("reason")`
  (external IO, holds no connection), and `@Traced` on `execute`. A check repeated across use cases becomes **one**
  `require-*` helper with a single error — defence in depth; the guard already ran. Entity → response mapping lives
  in `application/views.ts`; `@Injectable` mappers only when DI is needed; the persistence mapper sits by the repository.
- **RequestContext.** ALS store opened by the HTTP middleware with the correlation ids (a client `X-Correlation-Id`
  counts only if a valid ULID), the actor (set once; a second `setActor` throws) and a symbol-keyed extension bag for
  what only one entry needs. **Every dispatcher opens a context before working** (event context inherits correlation
  and sets causation; job context carries the persisted actor id) — otherwise `ctx.get()` throws and logs and audit
  trail lose correlation and actor; only an integration spec with real use cases catches it.
- **Transactions.** `TransactionManager` keeps the executor in ALS; `@Transactional` opens or joins, `requires_new`
  opens a savepoint (siblings run one at a time per parent scope). A joined call that fails marks the scope
  rollback-only: the root refuses to commit and skips `onCommit` even if the caller swallowed the error. A join (or
  savepoint) asking for a stricter `isolation`, or `readOnly` inside a read-write transaction, throws — options only
  apply when the physical transaction opens. A scope that already finished throws on `getExecutor`/`run`/`onCommit`
  (a stray promise outliving the transaction). SQLSTATE `40001`/`40P01` reaching the root (directly or in `cause`) re-runs
  the whole body, up to 3 attempts, each with a fresh scope: an aborted attempt's `onCommit` never runs, anything else the
  body does outside the database repeats. A query error swallowed inside a write transaction still fails the root (`25P02`),
  because Postgres has already aborted it: wrap the part that may fail in `requires_new`. `READ COMMITTED` by default; `REPEATABLE READ` for conditional read-then-write without a
  pessimistic lock; `SERIALIZABLE` rarely. `onCommit` is for cache, metric or webhook — never a domain event.
  `outsideTransaction()` alone reaches the root executor and throws inside a transaction: a record that must survive
  rollback is registered with `onRollback(cb)`, a success record is written inside. `onRollback` callbacks get the error and
  run once, after the root ends and outside any transaction; a retried attempt's never run, and those of an undone
  `requires_new` run however the root ends. They die with the process, so what may never be lost is written before the transaction opens. The manager stamps actor, correlation and origin on the
  physical transaction for a trigger-based audit trail. `transactional-coverage` fails an undeclared use case.
  **No IO inside a transaction.** `@NonTransactional("reason")` throws when called with a transaction active. Two
  patterns: (1) external read, then transactional write — do the IO in a `@NonTransactional` use case, then open a
  short `@Transactional` write with the result; (2) an IO handler that persists its result — the handler does the IO
  outside any transaction and records the outcome in its own short transaction (or via the outbox). Never wrap IO in
  `@ReadOnly` either.
- **Persistence.** `_kernel` is reserved. Schema = concept, singular `snake_case` (the module name); table =
  collection, plural; columns singular; foreign keys `[<role>_]<entity>_id`; enums `<entity>_<attribute>`; indexes
  `<table>_<columns>_idx`; pattern tables (`outbox`) stay singular, other singular tables are justified in the PR. The
  aggregator `src/db/schema.ts` (kernel tables directly, installed entries via the generated `platform-schema.ts`)
  feeds Drizzle and the `DatabaseModule`; `schema-completeness` fails a table it cannot reach. A migration is
  `NNNN_<module>_<slug>.sql` plus a journal entry whose `when` exceeds every existing one; it touches one schema (two
  owners → both names); once applied it is never renamed or rewritten. `db:check:journal` (first pre-push step, and a step of `light` in `ci.yml` and of `quality` in `full-suite.yml`, where an unresolved base fails) checks
  journal ↔ SQL pairing, increasing `when` and a new migration against origin's default branch — one born in the past is silently
  skipped forever; the migrator also fails when an applied-vs-journal comparison finds a skipped entry. `module add` generates an entry's migrations inside the product. A product's own migrations come from
  `pnpm --filter api db:generate:product <name>` (numbered `1000+`; the journal check rejects any other range for a new migration).

## Communication and asynchronous work

- **Facade (default).** `api/facades/<operation>.facade.ts`, exported by the module; the consumer imports the Nest
  module and injects it. It **shares the caller's transaction** (no `@Transactional` of its own). A per-item call in a
  loop asks the owner for a batch variant: N+1 across a boundary.
- **Event.** A contract consumed only inside its module lives in `infrastructure/events/`; one other modules consume is
  published in the owner's `api/events/` — the kernel holds only the `DomainEvent` base. An immediate answer, completion
  before returning or a fact another module owns → facade; ≥ 2 consumers, an optional, slow or decoupled consumer, or
  a cross-cutting reaction → event. An event costs debugging, ordering and versioning — never "in case someone listens".
- **Cross-module queries** (no JOIN across schemas), in order: point fact → the owner's facade; one combined detail →
  BFF composing facades in parallel, never in a paginated listing; aggregate report tolerating staleness → materialized
  view with ADR and owner; ad-hoc admin query → an ADR-documented view; cross-module listing with filter/sort → facade
  composition in the aggregating module, beyond that a read model with its own ADR, owner, schema and rebuild job.
- **Outbox.** All state is kernel-owned in `_kernel` (`outbox`, `outbox_dead`, `processed_events`). Publishing without
  an open transaction throws; correlation, causation, tenant and `traceparent` enter the envelope from the context,
  never the caller. Each handler runs in an event context and a linked span and receives the raw `EventEnvelope` under
  a **stable** consumer id (renaming re-runs history). A handler is registered with the kernel `@OnOutboxEvent(name)`,
  never a bare `@OnEvent`: the bare one swallows the handler's error, the event is marked published and is lost
  (`event-handler-conformance` spec). Guarantees: **at-least-once** with backoff (`min(2^n s, 1h)` + jitter) and a
  dead-letter table after `OUTBOX_MAX_ATTEMPTS` (default 14, past the 1h cap; the `outbox.dead_letters` gauge counts
  the table); a handler gets `OUTBOX_HANDLER_TIMEOUT_MS` (default 30s) and a timeout is an ordinary failure; a missing
  listener is not success; no global ordering, but **strict FIFO per aggregate** (`aggregate_type` + `aggregate_id`): only the
  oldest unpublished row by `seq` is claimable, across replicas and retries, so a failing event **holds back** the later
  ones of its aggregate until it succeeds or is dead-lettered. Pick an `aggregateId` no wider than the order you need. `seq`
  is taken at insert: two concurrent transactions on one aggregate are ordered only if they lock it. A replayed dead letter
  goes to the end of the queue. A wake-up drains batches until one comes back empty; dispatch starts at `onApplicationBootstrap`, after the listeners are registered; the lease is set and
  renewed per row on the Postgres clock and every publish/retry/dead-letter write is conditional on the lease token
  (a late worker cannot clobber a re-claimed row); dispatcher logs carry the event's `correlationId`; published rows and
  `processed_events` are purged by kernel jobs; `outbox:replay` (compiled: `node dist/db/outbox-replay`) refuses events
  whose payload was redacted (the owning flow re-emits) and bulk-replays dead letters with `--dead-since=<ISO>`;
  shutdown drains in-flight work (bounded, before the pool closes). An IO handler accepts a duplicate in the crash
  window; stateful per-delivery IO uses its own queue.
- **Maintenance jobs.** `@MaintenanceJob("<scope>.<action>")`, registered via `registerMaintenanceJob` **at the top of
  the job's own file** with cron and a unique `lockId`; a duplicate name or `lockId` throws at boot — a collision
  silences a job forever. The runtime opens a job context, takes a **session** advisory lock on a dedicated client off
  the pool and runs the body in autocommit; only `atomic: true` opens a pool transaction, after the lock. A business
  queue is no kernel concern: ADR first, weigh a real queue before hand-rolling a dispatcher (`maintenance-registry`).

## Observability

- **Logging.** pino JSON via `LoggerFactory.forModule(scope)`; every line carries request, correlation and causation
  ids, tenant and actor id; `trace_id`/`span_id` come from the instrumentation, never by hand. One line per request;
  bodies only in development; PII and secrets redacted at every depth. Messages in the product locale with English technical terms;
  event names `domain.subject_action`.
- **Tracing.** OTel auto-instrumentations; exporters come from env (none → nothing exported, trace ids still reach the
  logs). `@Traced` on use cases and handlers: in-process calls are child spans; an event consumer starts a **new trace
  linked** to the parent via `traceparent`. No span per repository method; attributes are small primitives, never payloads.

## Conformance specs

One mould: filesystem sweep, a sanity `it` on the glob, offenders `toEqual([])`, an allowlist with a reason per entry
and a dead-entry `it`; a new spec lives next to the code it guards; bypassing one without a justified allowlist entry
fails CI (`pnpm test:locks`, on every push). The gates are in `dev-workflow` § Gates; `pnpm test:coverage` runs one Vitest process over the four projects
(`api`, `api-int`, `api-e2e`, `web`) against real Postgres and Redis (Docker). e2e snapshots the exported `openapi.json`; a public facade gets a
shape snapshot. In Claude Code the harness enforces this earlier: `backend-protocol` refuses an `apps/api` edit until the
agent has loaded this handbook and blocks the write-time subset of the rules below on production `.ts` (not specs or tests); `backend-conformance` runs the
specs of this table when an agent that edited `apps/api/src` stops, and keeps it working while they fail.

| Spec                                                                               | Lives in                    | Enforces                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `authz-coverage`, `operation-id`, `transactional-coverage`, `idempotency-coverage` | `src/openapi/`              | one access mode per route; explicit, unique, camelCase `operationId`; declared tx participation (`.run(` does not count); `@Idempotent` or `@NotIdempotent` on every mutating route, never `@Idempotent` on a read |
| `module-boundaries`                                                                | `src/modules/`              | layer table, cross-module surface, no database-folder import, no `pg`/`.transaction(` in a module, production never imports build-ignored test support, RULE A and C                                               |
| `template-kernel-only`                                                             | `src/modules/`              | the template boots with no entry; deleted by the first `module add`                                                                                                                                                |
| `schema-completeness`, `check-journal`                                             | `src/db/`                   | every `*.table.ts` reachable from the aggregator; journal ↔ SQL pairing, monotonic `when`, nothing born in the past                                                                                                |
| `error-namespace`                                                                  | `shared/kernel/errors/`     | `TYPE_BASE` = module folder; a module 403/503 error carries a module-namespaced `type`, the transversal ones stay in the kernel                                                                                    |
| `maintenance-registry`                                                             | `shared/kernel/scheduling/` | unique job name and `lockId`; an atomic job never calls `outsideTransaction()`                                                                                                                                     |

## Golden Rules

Each rule names its gate; the sections above carry the rest.

1. A controller only receives input, calls the use case and returns a DTO; a use case never returns an entity; a repository never returns a raw row. Gate: review.
2. Modules talk only through a facade or event, never a foreign repository, use case, port or table; a facade re-exports every type it returns. Gate: `module-boundaries` spec, hook.
3. One Postgres schema per module; a new table enters `src/db/schema.ts` in the same commit. Gate: `schema-completeness` spec.
4. `domain/` imports no NestJS, Drizzle, Zod, `RequestContext` or logger. Gate: hook, lint.
5. An event leaves only via `OutboxPublisher.publish` inside `@Transactional`; never `EventEmitter.emit`; its handler uses `@OnOutboxEvent`. Only the kernel's in-process signals (`rate-limiter.degraded`/`.recovered`, not outbox events) are exempt, by allowlist. Gate: hook, `event-handler-conformance` spec.
6. `@Transactional` on multi-repository writes; external IO and a second pool connection never inside the transaction; a repository takes no `tx` parameter. Gate: `transactional-coverage` spec, hook.
7. Logger via `LoggerFactory.forModule`; no `console.*`. Gate: lint, hook.
8. `throw` is the only error path; no `Result<T>`/`Either`. Gate: hook.
9. A mutating route with an external effect or aggregate creation is `@Idempotent`, never on a read; every other mutating route says why with `@NotIdempotent(reason)`. Gate: `idempotency-coverage` spec, review.
