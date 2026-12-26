# Template changelog

Version truth = git tag + this entry (AD-006); `package.json` is not bumped on
release. Each version lists the contract-breaking changes and the steps for the child
to apply on `copier update`.

## v11.0.0

The event queue now keeps the order it promises: events of one record are delivered in the order they were written, even when one fails or several replicas run. Major because an event that keeps failing now holds back the later ones of the same record, and because the update brings a database migration.

### Changes

1. **The outbox delivers in strict order per aggregate (#86).** `_kernel.outbox` gains a `seq` identity column (`kernel_outbox_seq` migration) and the dispatcher claims only the oldest unpublished event of each `aggregate_type` + `aggregate_id` (`outbox.dispatcher.ts`). A retry in backoff, a second replica or two events in the same millisecond no longer reorder them. The cost: a failing event holds back its aggregate until it succeeds or is dead-lettered, a few hours with the default `OUTBOX_MAX_ATTEMPTS`. Other aggregates are not affected. Bulk replay of dead letters keeps their original order.
2. **A stalled LISTEN connection no longer holds back the outbox poll (#102).** The poll reconnects and dispatches in parallel.
3. **`TransactionManager.onRollback(cb)` (#109).** The place for a record that must survive a rollback, such as the audit of a failed attempt. It gets the error and runs once, after the transaction ends and with its connection released. Attempts that are retried do not fire it.
4. **A public route can name its own idempotency scope (#120).** `@Idempotent({ ttlHours, anonymousScope: (req) => ... })` replaces the IP, which many people share behind a NAT or proxy. An authenticated actor still wins, an empty value falls back to the IP, and only a hash is stored (`idempotent.decorator.ts`).
5. **`main.ts` and `src/db/**`count for coverage (#116).** Only the process shells`db/migrate.ts`and`db/seed.ts` stay out (`vitest.coverage.mts`).
6. **The docs stop claiming `exactOptionalPropertyTypes` (#113).** The flag stays off on purpose: turning it on would break the types of five catalog entries and of product code. `code-quality` also says that `as unknown as` is caught in review, not by lint.

### Child migration steps (copier update from v10.0.0)

1. Leave the conflicts in `apps/api/drizzle/migrations/meta/` as copier wrote them, resolve the others, then run `pnpm install && pnpm platform template migrate --target v11.0.0`. It restores the product's journal and snapshots and regenerates the kernel migration at the end of the product's chain. It refuses to run while the schema has a change without a migration.
2. `pnpm --filter api db:check:journal && pnpm test:int` — proves the chain and the new column.
3. Look at the `aggregateId` of each event (`grep -rn "aggregateId:" apps/api/src/modules`): events that share one now wait for each other. An id wider than the order you need, such as the tenant, lets one failing event stop everything under it; use the record's own id.
4. The migration numbers every row of `_kernel.outbox` with the table locked. On a large outbox, deploy outside peak hours.
5. `pnpm test:coverage && pnpm coverage:floor` — a product with its own scripts in `apps/api/src/db/` now sees them in the report: cover them.

## v10.0.0

Failures that used to pass unnoticed now show up: a transaction Postgres aborted is tried again, an integration test can no longer run `@Transactional` without a transaction, and a link that reloads the whole app is a lint error. Major because the last two can turn a product red until it is fixed.

### Changes

1. **A transaction aborted by a deadlock or a serialization conflict is retried (#107).** On SQLSTATE `40001` or `40P01` the root transaction re-runs its body, up to 3 attempts, each with a fresh scope, and logs `transaction.retry` (`transaction-manager.ts`, `isTransientTransactionError` in `pg-errors.ts`). `onCommit` callbacks of an aborted attempt never run. Anything else the body does outside the database repeats, so it belongs in `onCommit` or outside the transaction. Adapted from a contribution by @Beehtrix (#138).
2. **`@Transactional` without a registered manager always rejects (#108).** `NODE_ENV=test` no longer turns it into a plain call. Only the unit setup opts in, through `allowTransactionalPassThrough()` (`apps/api/test/setup/unit-env.ts`), so unit specs that load that file need no change. An integration spec that builds a `TransactionManager` by hand and never registers it now fails. The error is a rejected promise, no longer a synchronous throw.
3. **New lint rule `platform/no-raw-internal-anchor` (#119).** It flags `<a href>` to an internal path, and an `href` held in a variable without `target="_blank"` or `download`, in `src/**/*.tsx` outside `shared/ui`, tests, specs and the kernel's error and not-found pages. External URLs, `mailto:`, `tel:` and `#anchor` stay free.
4. **A long boot migration no longer marks the api container unhealthy (#100).** The api image healthcheck uses `--start-period=600s` instead of `25s`. The first good answer ends the period, so a normal boot takes the same time; an api that hangs at boot without exiting is reported after about 11 minutes instead of 2, and a rolling deploy waits that long (`docs/dev/deploy.md`).
5. **A write transaction no longer pretends to commit after a swallowed query error.** Postgres aborts the transaction at the first failed query and answers `COMMIT` with a silent rollback, so `run` used to resolve, fire `onCommit` and save nothing. The root now runs a `SELECT 1` before `COMMIT` in write transactions and rejects with `25P02` (`transaction-manager.ts`). Code that expects a query to fail inside a transaction wraps it in `requires_new`.
6. **`identity` 4.1.2: a duplicate e-mail under concurrency answers 409, not 500** (`ADV-20261225-01`).

### Child migration steps (copier update from v9.3.0)

1. `pnpm lint` — for each `platform/no-raw-internal-anchor`, replace the `<a>` with the router's `Link` (`next/link` on the Next shell) or a `shared/ui` wrapper around it. An external URL held in a variable gets `target="_blank" rel="noreferrer"`.
2. `pnpm test:int` — a spec that fails with `@Transactional sem TransactionManager registrado` was running without a transaction. Use `withTestDb`, or call `txm.onModuleInit()` right after building the manager. If it then fails for another reason, the old green was hiding a defect: look at the code before changing the assertion.
3. A product with its own vitest `setupFiles` for unit specs calls `allowTransactionalPassThrough()` (`shared/kernel/transactional/pass-through`) in that file.
4. A product with its own api Dockerfile, or a healthcheck set in the orchestrator, raises the start period there: the platform image does not reach it.
5. `pnpm platform module update identity` — brings identity 4.1.2 (skip if it is not installed).
6. Look for a query error caught inside a transaction without being thrown again: it used to lose the whole write in silence and now fails with `current transaction is aborted`. Move the risky query to `requires_new`, or use `onConflictDoNothing`.
7. Look for IO inside a transaction that is not in `onCommit` (an HTTP call, an e-mail, a push to an array declared outside the body): it can now run up to 3 times. `grep -rnE "@Transactional|([tT]xm?|[tT]xManager|[tT]ransactionManager)\.run\(" apps/api/src/modules` lists the candidates.

## v9.3.0

Keeping a product current and starting work in it take fewer steps: one command updates an installed module, one prepares a checkout or a worktree, and non-breaking template versions are applied together.

### Changes

1. **`pnpm platform module update <name>` does the update.** It used to print a pointer to a nine-step manual routine. It now replaces the files the product never touched, three-way merges the ones it edited, adds new `.env` keys, applies only the new migrations, regenerates the contract, runs the module's tests and moves the lock. On a conflict it stops with exit 16 and the lock unchanged; `--continue` resumes, `--dry-run` shows the plan (`scripts/platform/lib/commands/update.mjs`, `port-module-update` skill).
2. **New `pnpm dev:setup`.** Writes the `.env` files, installs, brings up Postgres and Redis and migrates. In a git worktree it gives the api and the web their own ports, database, Redis index and cookie prefix on the main checkout's containers (`scripts/dev-setup.mjs`, `docs/dev/local-environment.md`). On the Next shell, `pnpm dev` in a worktree now listens on that port instead of always 3001.
3. **Template updates group the non-breaking versions.** `pnpm platform status` and the session hook print the update cycles: a major alone, the minors and patches between two majors in one jump. The `template-update` routine follows them and repeats the final gate only when something was committed after the last green one.
4. **At most one template release a week**, except a security fix or a defect that stops a product (`docs/dev/template-update.md`).
5. **QA hands over the running app, not Storybook links (#142).** The orchestrator leaves the feature running on the local dev host and gives one URL per screen; stories and screenshots stay as its own evidence (`ca-full-cycle` `references/review.md` § 2, `design-loop`).
6. **The full suite runs its jobs in parallel.** In `full-suite.yml`, `test-coverage` no longer waits for `quality`; a release still needs both. A red `quality` now also spends the coverage minutes.
7. **A `[locale]` product is no longer stuck on a red test (#140).** `module-boundaries` does not require a route file listed in `.platform-deleted`, and `root-layout.test.tsx` keeps the real `next/navigation` under its mock.
8. **`module add` no longer fails in a repository with an `origin`.** Installing an entry that ships a migration ran `db:check:journal` before the migration was in the lock, and the check refused it (exit 9). The lock is now written first (`scripts/platform/lib/migrations.mjs`).

### Child migration steps (copier update from v9.2.0)

None — copier update is enough.

## v9.2.0

People wait less for a change: staging images build beside the CI gate instead of after it, and `ca-full-cycle` stops holding work back while a check runs. No check on a product's push or release was removed.

### Changes

1. **Staging images build in parallel with the gate.** In `ci.yml`, `images` is now one job per image (`api`, `web`) that starts right after `detect` and publishes only `:sha-<commit>`. `deploy-staging` waits for `light`, `database` and both images, moves `:staging` to that commit and calls the webhook, so a red gate still never reaches staging. The cost: a push with a red gate now spends the image build minutes too. The check `Images (api + web)` became `Image (api)` and `Image (web)`.
2. **`ca-full-cycle` 1.5.0: the next wave starts while the previous one is verified.** The wave verifier works in a detached worktree of its own; the pipeline runs at most one wave ahead, and keeps the old barrier for P0 runs, Exclusive waves and waves with a deviation or a flaky test (`references/implement.md` § 3).
3. **The last wave has no verifier when the Reviewer runs.** The Reviewer reads the same tree, now also checks that no promised file was dropped, and aims a mutant at that wave. P0 runs, an Exclusive last wave and runs with a waived Reviewer keep the verifier.
4. **The Final gate runs while the Reviewer reads.** Mutants and probes still wait for the gate to finish (`references/cards/reviewer.md`).
5. **Small gaps are fixed inline.** Up to 2 files and 20 lines, already pinned down by a verdict, outside P0 and sensitive areas; a weak test or a surviving mutant always goes back to a worker, and the next independent reader re-checks the fix (`references/implement.md` § Small gap).
6. **`heavy-run-guard` queues instead of denying, and scoped runs never wait.** A runner given a file and `pnpm test:locks` pass at once, even with a suite running; a whole suite, typecheck, lint, build, install or `git push` waits inside the hook (up to 10 min behind a live run, then 2 min on load alone) and only then is denied (`.claude/hooks/heavy-run-guard.mjs`, `lib/heavy-command.mjs`). A `git push` is new to the list: its pre-push gate competes like any other.

Template repository only: the release gates start together and only the tag waits for all of them; `template-ci.yml` checks the catalog entries the diff reaches (`scripts/platform/ci-catalog-scope.mjs`) and leaves the matrices to a release already running on the same commit.

### Child migration steps (copier update from v9.1.0)

1. `grep -rn "Images (api + web)" .github` — no hit expected; a ruleset or workflow that names that check must name `Image (api)` and `Image (web)` instead.

## v9.1.0

`ca-full-cycle` can close a low-risk run without the independent Reviewer, so a screen adjustment no longer pays for a review sized for a payment flow.

### Changes

1. **Plan may waive the Reviewer (#141).** The decision is made once, in the `plan.md` header (`**Reviewer:** yes | waived — <reason>`); no line means the Reviewer runs. It is never waived for a P0 run or one that touches permissions, money, data integrity, a migration or schema, the HTTP contract, shared code, root config, more than one package or an Exclusive task (`.agents/skills/ca-full-cycle/SKILL.md` § When the Reviewer is waived).
2. **A waiver can only be revoked after Plan.** A diff that reaches the list above, a deviation, a fix round, a red Final gate or a broken-vs-AC finding at QA brings the Reviewer back.
3. **A waived run still closes with evidence.** The orchestrator runs the Final gate once, checks the evidence of each AC and writes `review.md`; the QA handoff says that no independent review ran, and why (`references/review.md` § 1a).

### Child migration steps (copier update from v9.0.0)

None — copier update is enough.

## v9.0.0

A push stops paying for the whole test suite, and the agent sizes its checks to the change. CI on push and pull request becomes a light gate (static checks, contract, conformance specs and the unit tests the diff reaches); the full suite, with integration, e2e and coverage, runs once, at the release. `ca-full-cycle` moves to 1.4.1, where tests and gates are a judgement made at Plan and audited by the Reviewer. Major because staging is no longer gated by the full suite and the CI job names changed.

### Changes

1. **`ci.yml` runs a light gate instead of the full suite.** The `suite` job is gone. `light` runs lint, typecheck, `db:check:journal`, `contract:check`, `pnpm test:locks` and `vitest --changed` (only the unit tests that import a changed file; all of them when the base commit cannot be resolved). `database` runs `pnpm test:int` when `apps/api/drizzle/` or `apps/api/src/db/` changed, before the image reaches staging. Builds outside Docker, e2e, coverage, the Storybook build and the harness and eslint-config tests no longer run on a push.
2. **Docs-only changes skip the gate, never the images.** When a push or PR touches only `.md` and `.ca-plans/` files, `light` and `database` are skipped; on `develop` the images are still built, because `release.yml` promotes the image of the top commit.
3. **The full suite runs at the release, and on demand.** `release.yml` still calls `full-suite.yml`, which also accepts `workflow_dispatch`: `gh workflow run full-suite.yml --ref develop` rehearses a release before `production` moves. Its `test-unit` job is gone: `pnpm test:coverage` already runs the same projects.
4. **New script `pnpm test:locks`.** The api conformance specs and the web guards (stories, component docs, design catalog) alone, in seconds and without Docker.
5. **One rule for local verification (#141).** `dev-workflow` § Verification replaces the fixed "Done = `pnpm check && pnpm test:coverage`": what to run follows the risk and reach of the change, from nothing (copy, styling) to the full suite; the user sees an adjustment before any long check; the reply says what ran and what was skipped. `testing`, `agent-harness` and `ca-full-cycle` point to it.
6. **`ca-full-cycle` 1.4.1.** Each AC gets the cheapest proof that would catch it being wrong (`test`, `existing`, `read`, `qa`, `gate`, `probe`); a wave gate runs only when a later wave builds on it; a light non-P0 run has no wave verifier; Plan picks a scoped or full Final gate; dispatches carry an effort next to the tier; a run stops for the user after 5 fix rounds. The Reviewer stays mandatory.
7. **Hooks read the new run artifacts.** `wave-plan-check` no longer takes files named in `Tests:` or `Done when:` for ownership; `qa-retro-ledger` refuses a `route: broken-vs-AC` finding closed as `preference`.
8. **`docs/dev/template.md` lost the conflict markers** that shipped in v8.0.0.

### Child migration steps (copier update from v8.0.0)

1. `grep -rnE "needs:.*(suite|test-unit)" .github/workflows` — the only expected hit is the `publish` job of `release.yml`. Any other names a job that no longer exists and invalidates the workflow (no CI, no staging deploy): point it at `light`, or delete it.
2. If `develop` or `main` has required status checks (branch protection or a ruleset), remove every `Full suite / …` context: they no longer report on pull requests and would leave each PR pending. Require `Lint + typecheck + related tests` instead.
3. Staging is no longer gated by e2e and coverage. A product that wants the full suite earlier adds its own workflow that calls `./.github/workflows/full-suite.yml`; do not edit `ci.yml`.
4. `pnpm check && pnpm contract:check && pnpm test:locks` — the light gate, locally.
5. `gh workflow run full-suite.yml --ref develop` — before each `pnpm release`; a release is otherwise the first full run of the accumulated commits.

## v8.0.0

The kernel stops trusting callers: transactions, outbox handlers, request validation and error output now fail loudly where they used to fail silently, the conformance specs read every import and route, and the harness lets a product keep its own hooks and deleted files. A product with modules will see new red in `pnpm test`, `pnpm check` and a few boot checks the first time it updates; the migration steps list each one. Catalog entries `identity` 4.1.1, `attachment` 4.0.1 and `notification` 3.2.1 ship with it.

### Changes

1. **A finished transaction scope can no longer be reused (#105).** `TxScope` gained `closed`; `getExecutor`, `run` and `onCommit` throw `TransactionClosedError` on a stray continuation after COMMIT/ROLLBACK (`apps/api/src/shared/kernel/transactional/`). Fire-and-forget work started inside a transaction now fails loudly instead of writing on a released connection.
2. **A failed join makes the transaction rollback-only (#106).** A joined `run`/`@Transactional` that throws marks the scope and the root throws `TransactionRollbackOnlyError` instead of committing; `onCommit` hooks no longer fire after a server-side ROLLBACK (`transaction-manager.ts`). Code that swallowed an inner error and relied on the partial commit now gets an error.
3. **A join asking for stricter isolation or `readOnly` throws (#107, partial).** `TransactionOptionsConflictError` when a joined call or `requires_new` savepoint asks for a higher isolation or `readOnly` inside a weaker or read-write transaction. A `@ReadOnly` use case called from a `@Transactional` write must move out or the outer must open with the stronger option. Retry on 40001/40P01 is not included.
4. **Integration tests run real transactions, and sibling savepoints are serialized (#108, #109, partial).** `withTestDb` registers the `TransactionManager`, so `@Transactional` is no longer a no-op in `apps/api/src/shared/test/int/with-test-db.ts`; parallel `requires_new` savepoints under one scope run one at a time, so a rollback no longer undoes a sibling. The on-rollback hook is not included.
5. **`@NonTransactional` asserts there is no active transaction (#92).** It wraps the method and throws `NonTransactionalInTransactionError` inside a transaction (`transactional.decorator.ts`); the backend handbook documents the two IO patterns. The pool connect callback also keeps the AsyncLocalStorage context, so request/transaction context survives queued acquisitions (#110, `infra/database/application-pool.ts`).
6. **Outbox handlers fail loudly through `@OnOutboxEvent` (#83, #89, #98).** The new kernel decorator `shared/kernel/events/on-outbox-event.decorator.ts` (`@OnEvent` with `suppressErrors: false`) lets a handler error reach the dispatcher (retry, backoff, dead letter) instead of marking the event published. `event-handler-conformance.spec.ts` fails a bare `@OnEvent` under `event-handlers/` and any `emitter.emit` outside the kernel rate-limiter signal. `@Traced`, `@Transactional` and `@MaintenanceJob` now copy the metadata of the decorators below them (`copy-method-metadata.ts`), so `@Traced() @OnEvent(...)` no longer silently unregisters. `notification` 3.2.1 switches its handler.
7. **The dispatcher is bounded, lease-guarded and drains (#84, #87, #90, #91, #99).** Each handler races `OUTBOX_HANDLER_TIMEOUT_MS` (default 30000, 1000-55000; the hung handler keeps running, so consumers stay idempotent via `markIfNew`); publish, retry and dead-letter writes are conditional on the row's lease token and a late worker logs `outbox.lease_lost`; dispatch starts at `onApplicationBootstrap` (`onModuleInit` is gone); a wake-up repeats batches until one comes back short, oldest-due first; lifecycle logs carry the event's `correlationId`. No migration.
8. **The retry budget reaches the 1h backoff cap, dead letters are counted and replayable (#88, #85).** `OUTBOX_MAX_ATTEMPTS` defaults to 14 (was a hard-coded 8, about 8 minutes) and an `outbox.dead_letters` OTel gauge exists. `outbox:replay` now runs `node dist/db/outbox-replay.js` (works in the runner image) with `--dead-since=<ISO>` for bulk replay; `outbox:replay:dev` keeps ts-node.
9. **The outbox promises best-effort FIFO per aggregate (#86, partial).** Order holds within a batch only, and a backoff on one event does not hold back later events of the same aggregate; `README.md.jinja` and the backend handbook now say so. Strict per-aggregate order needs a sequence column and a head-of-aggregate claim (a migration), not done here.
10. **Failed SQL no longer leaks bound parameters (#124).** `sanitizeError`/`safeErrorMessage`/`safeException` (`apps/api/src/shared/kernel/errors/sanitize-error.ts`) unwrap `DrizzleQueryError` to the driver cause for the pino `err` serializer, `outbox.last_error` and every `recordException` site. Route any error you record yourself through the same helper.
11. **Log redaction covers every depth, case-insensitively (#126).** `logFormatters.log` runs each line and the `err` output through `redactValue` (`log.redact.ts`, `log.serializers.ts`, `logger.factory.ts`); `redactValue` recurses only into plain objects. Product log fields whose names contain a sensitive fragment (token, secret, link, email...) are now masked at any depth.
12. **OTel stops exporting raw query strings and an undeclared logs signal (#125).** `QueryRedactingSpanProcessor` strips `?query` from `url.full`/`http.url`/`http.target` and masks `url.query`; pg `enhancedDatabaseReporting` is off; with an endpoint, `logRecordProcessors: []` keeps logs on stdout (`tracing.setup.ts`).
13. **Error responses are fixed-title and always logged (#123, #93, #94).** `ProblemDetailsFilter` uses `notFoundTitle` / `internalTitle` for 404 and 5xx, so Nest's query-echoing default and raw 5xx messages never reach the client; body-parser 4xx errors (413, 415, bad charset) keep their status with `requestRejectedTitle`; the filter writes the access log line for every error (4xx `warn` without stack, 5xx `error`) and `LogInterceptor` no longer logs errors. A product message pack must add `notFoundTitle` and `requestRejectedTitle`.
14. **Small logging and docs fixes (#122, #97).** The pretty transport loads only for `NODE_ENV=development`, so `staging` no longer needs `pino-pretty`; `/docs` loads `@scalar/api-reference@1.88.2` with SRI (bumping it means recomputing the sha384 constant in `apps/api/src/docs/docs.ts`); `Content-Disposition` drops backslashes and lone surrogates instead of throwing `URIError`.
15. **A failed idempotency snapshot write cannot cause a duplicate effect, and a replayed 4xx equals the original (#79, #80, #128).** `IdempotencyInterceptor` logs `idempotency.snapshot_failed` and returns the real response; the key is never downgraded to `failed`. Stored client errors hold the rendered problem document (`toProblem`, exported from `problem-details.filter.ts`). The handbook states that a stored 4xx (not 429) is replayed until the TTL, so a caller that fixed the cause sends a new key. The interceptor now injects `LoggerFactory`.
16. **Every mutating route declares its idempotency, and the web transport sends a key on every mutation (#81).** `packages/api-client/src/client.ts` adds `crypto.randomUUID()` to POST/PUT/PATCH/DELETE unless the caller passed one; the API still dedupes only `@Idempotent` routes. The new kernel `@NotIdempotent("<reason>")` (`shared/kernel/idempotency/idempotent.decorator.ts`) records the opposite decision, and `idempotency-coverage` fails a POST/PUT/PATCH/DELETE route with neither, one with both, or an `@Idempotent` read route. An installed catalog entry that declares neither anywhere predates the rule and is exempt until it is updated. Every catalog entry now declares both kinds; `identity` `resendAccessLink` becomes `@Idempotent`. `tag` 3.1.3 ships with it.
17. **Rate-limit keys include the HTTP method, the limiter has a breaker, Redis connects at boot (#120, #82, partial).** Keys are `ip:<bucket>:<METHOD>:<route>` (counters reset once); `ResilientRateLimiter` skips Redis for 5 s after a failure; `RedisConnection.onModuleInit` connects eagerly; a production boot with `TRUST_PROXY_HOPS=0` logs `trust_proxy.hops_zero`. The idempotency scope on public routes is unchanged.
18. **`AccessGuard` answers 401 for an anonymous caller on a non-public route (#95, #68).** It runs before the product policy, so a policy that returned `false` for anonymous callers (403 before) now gets 401. A new e2e, `apps/api/test/access-guard.e2e-spec.ts`, proves `AccessGuard` is the `APP_GUARD` (403 `access-policy-missing` on an undeclared route); it is template-only and the first `module add` deletes it.
19. **`WEB_ORIGIN` must be a bare http(s) origin (#96).** `webOriginSchema` (`apps/api/src/shared/config/env.ts`) rejects a trailing slash, a path or a non-http scheme, which used to break CORS and the CSRF origin check silently; boot fails fast with a message.
20. **The global Zod pipe is strict (#121).** `StrictZodValidationPipe` (`shared/kernel/http/strict-zod-validation.pipe.ts`) answers 500 for a `@Body/@Query/@Param` typed with anything but a Zod DTO; `@UploadedFile`-style params are exempt. `identity` 4.1.1 adds `AccessLinkAvatarUploadBodyDto` because `@Body("token") string` was rejected by it.
21. **`module-boundaries` reads every import form and enforces the handbook table (#70, #71, #72, #73, #74).** `parseImports` (`shared/test/unit/source-survey.ts`) is AST-based (static, type, side-effect, re-export, `require`, `import()`, `.js` specifiers) and an unresolved relative import is an offender. A module may leave `modules/` only into `shared/`; `api/` may not import `domain/entities/`; `domain/` stays pure; `shared/infra/database/**` is kernel-private; `pg` values and `.transaction(` calls are rejected in modules; a new RULE E fails production code importing what `nest-cli.json` ignores; missing roots and file-wide allowlists no longer pass. `DrizzleExecutor` is now `Omit<DrizzleRootExecutor, "transaction">` (`drizzle.provider.ts`); use `@Transactional({ propagation: "requires_new" })` for a savepoint. The CI `dist` boot smoke from #73 is not added.
22. **Coverage specs read real routes, decorators and constants (#65, #67, #69, #75).** `transactional-coverage` scans both use-case spellings and accepts only decorators; `authz-coverage` enumerates controllers from the `AppModule` graph (inherited handlers, orphan controllers, one access mode per route); `maintenance-registry` resolves jobs named by a constant and fails on one it cannot resolve; the contract snapshot compares parameters, optional fields, array items and enums and refuses an empty snapshot.
23. **The hygiene baseline is the template baseline plus a product overlay (#77), and 403/503 error types are swept (#78).** `harness-hygiene-baseline.product.json` (ships `{}`, in `_skip_if_exists`) holds the product's records; `HYGIENE_BASELINE=write` rewrites only it, `write-template` is for template maintainers. Every module error class with `status` 403 or 503 must have a `type` under the module's `TYPE_BASE`.
24. **Migrations run without the app's statement timeout; dedicated DB clients get timeouts (#100, #102, partial).** `DATABASE_MIGRATION_STATEMENT_TIMEOUT_MS` (default `0`, no ceiling) feeds the migrator pool and lock client (`apps/api/src/db/migrate.ts`); connect, keepalive and a client-side `query_timeout` live in `baseConnectionConfig`, so the outbox LISTEN client inherits them. The poll still awaits the LISTEN reconnect (bounded by the connect timeout) because un-awaiting it broke the outbox int-spec.
25. **Maintenance jobs default to UTC (#103).** `@MaintenanceJob` passes `timeZone: "UTC"` to `@Cron` when its registry entry declares none (`maintenance-job.decorator.ts`), so a job fires at the same wall-clock time on every host.
26. **`db:check:journal` is a CI gate and the migrator cross-checks the journal (#66, #127).** An unresolved base ref is an error when `CI=true` and the repo has an `origin` remote; `full-suite.yml` and `template-release.yml` run `pnpm --filter api db:check:journal` (checkout `fetch-depth: 0`); `runMigrations` fails the deploy listing a journal entry drizzle skipped. `checkAgainstBase` takes an optional `baseRef` and its spec pins `origin/main`, so `pnpm test` is green in products whose default branch is not `main` (`apps/api/src/db/check-journal.ts`).
27. **`attachment` 4.0.1 uses an idle upload deadline and `head()` maps only 404 to not found (#101).** `putStream` aborts after `STORAGE_REQUEST_TIMEOUT_MS` with no byte moving instead of a total deadline; 403 is rethrown and 5xx becomes `StorageUnavailableError` (`s3-storage.adapter.ts`).
28. **CI shuffles e2e, runs harness and eslint-config tests, and mirrors both in the release gate (#111, #115).** The stray `--` in `pnpm test:e2e -- --sequence.shuffle` is gone; a `tooling` job in `full-suite.yml` runs `pnpm harness:test` and `pnpm --filter @workspace/eslint-config test`; `template-release.yml` mirrors them. `format:check` stays template-only.
29. **Inline lint suppression is blocked, FSD lint is stricter (#113, #118, partial).** `noInlineConfig` in `packages/eslint-config/base.js` ignores inline `eslint-disable` (exceptions move to the app's `eslint.config.js`); `fsd.js`/`fsd-next.js` enable `boundaries/no-unknown-files` and anchor `app`, with canary lint tests. `exactOptionalPropertyTypes` is not enabled and the docs now say so.
30. **The api-client transport is under lint, tests and coverage (#114).** `packages/api-client` gets a `lint` script, a vitest project, a 90 coverage glob and `src/client.test.ts` (CSRF double-submit, array serializer, 401, correlationId); `client.ts` serializes Date/object params instead of `[object Object]`.
31. **A per-file coverage floor (#116, partial).** `pnpm coverage:floor` (`scripts/coverage-per-file.mjs`, right after `pnpm test:coverage` in both workflows) fails any file under 80/70/80/80 unless it sits in the commented `ALLOWLIST` with its current numbers as a ratchet. Aggregate thresholds are unchanged and the `main.ts`/`db/**` exclusions remain, flagged as known debt.
32. **Images and webhooks (#104, #135).** API images drop chromium and `PUPPETEER_*` and every external `FROM` is pinned by `@sha256` digest; `STAGING_DEPLOY_WEBHOOK`/`PRODUCTION_DEPLOY_WEBHOOK` accept several whitespace-separated URLs and each POST must answer 2xx. A product that renders PDFs installs chromium in its own image.
33. **`pnpm platform feedback` accepts the platform-owned test and contract paths (#76).** `apps/api/src/main.ts`, `apps/api/src/openapi/**`, `module-boundaries.spec.ts` and `apps/api/vitest.*` are accepted; `apps/web/.env` is treated as child-created by the shipped-docs audit.
34. **Hooks check what a compound commit stages and catch more branch spellings (#112, #117).** `commit-no-stubs` replays earlier `git add` segments on a throwaway index; `branch-only-in-worktree` blocks clustered flags, `--create`, `--track`, `git stash branch`, `git branch -m/-c` and `--detach`.
35. **Products get a hooks seam, and the release guard is renamed (#134, #136).** `.claude/hooks/product-hooks.mjs` runs the product's `.claude/product-hooks/<Event>/*.mjs` for every event (first exit 2 blocks); `release-guard` is now `platform-release-guard` (hook, test, settings entry, docs). Documented in `docs/dev/template.md`.
36. **A product can keep a deleted platform file deleted (#133).** List paths in `.platform-deleted`; `scripts/platform/apply-deleted.mjs`, run by a copier `_tasks` entry after every render, removes them again.
37. **Smaller harness fixes (#132, #64).** The Next shell `root-layout.test.tsx` no longer ships an `eslint-disable`; `ca-full-cycle` accepts `Design: none — <reason>` for runs that need no prototype.
38. **Web shells (#130, #129, #119, partial).** The Next shell typechecks stories (ambient `import.meta.glob` overload); `mockRouter({ searchParams })` also mocks `useSearchParams`; the handbook requires router-aware anchors for internal navigation (docs only, no lint rule).
39. **Opt-in locale and cookie-prefix seams (#131, #63).** `RootLayout` accepts an optional `lang` and the error page text comes from `registerErrorCopy`; `identity` 4.1.0 derives default cookie names from `COOKIE_PREFIX` (default `app`: `__Host-<prefix>_session/_device`, `<prefix>_csrf`), forwarded by `VITE_COOKIE_PREFIX` / `NEXT_PUBLIC_COOKIE_PREFIX`. Existing names are kept.
40. **e2e requests can no longer land on another process (#60).** `createE2eApp` listens once on `127.0.0.1` (`shared/test/e2e/loopback-listen.ts`). supertest used to open a wildcard `::` listener per request and then connect to `127.0.0.1`. On macOS and Windows, another server already holding that port could answer instead, which made the identity devices e2e flaky with a 404. A spec's own `listen(0)` call on that server still works, and the SSE and download specs in `identity` and `attachment` now bind loopback.
41. **Products can add a global mutation error surface and turn it off for a single mutation (#137).** `registerMutationErrorHandler` (`apps/web-vite/src/app/query-client.ts`, `apps/web-next/src/_app/config/query-client.ts`) receives every failed mutation; with nothing registered, nothing happens. A screen that renders the failure inline opts out with `useMutation({ meta: { inlineError: true } })`, and `meta` is typed by `mutation-meta.d.ts`. A product that put its own `MutationCache` toast into `query-client.ts` should move it into this seam. The Next shell's vitest no longer reads developer `.env*` files (`envDir: false`, #62).

### Child migration steps (copier update from v7.2.0)

1. If the product has its own `.claude/hooks/release-guard.mjs`: after `copier update`, move it to `.claude/product-hooks/PreToolUse/release-guard.mjs` and delete its entry from `.claude/settings.json` (the platform now owns that hook name as `platform-release-guard`).
2. Review env vars: make every `WEB_ORIGIN` a bare origin (`https://app.example.com`, no trailing slash or path); behind a proxy set `TRUST_PROXY_HOPS` to the proxy count (production boot warns on 0); set `OUTBOX_MAX_ATTEMPTS=8` to keep the old retry budget; optionally set `OUTBOX_HANDLER_TIMEOUT_MS`, `DATABASE_MIGRATION_STATEMENT_TIMEOUT_MS` and `COOKIE_PREFIX` (see `apps/api/.env.example`).
3. `pnpm platform module update identity attachment notification tag` — ports identity 4.1.1, attachment 4.0.1, notification 3.2.1 and tag 3.1.3 (skip entries that are not installed).
4. Switch every outbox handler under `apps/api/src/modules/**/event-handlers/` from `@OnEvent` to `@OnOutboxEvent` (`shared/kernel/events/on-outbox-event.decorator`); `grep -rn "@OnEvent(" apps/api/src/modules` lists them.
5. Type every `@Body/@Query/@Param` with a `createZodDto` DTO; the strict pipe answers 500 for `string`, `number`, `Record`, `any` or `unknown`.
6. A product message pack must define `notFoundTitle` and `requestRejectedTitle`.
7. Replace `executor.transaction(...)` in repositories with `@Transactional({ propagation: "requires_new" })`; `pnpm check` finds them.
8. Re-read policies and clients that depended on 403 for anonymous callers (now 401 from `AccessGuard`), jobs that relied on the host time zone (add `timeZone` to the registry entry to keep it), and any `@ReadOnly` use case called from inside a `@Transactional` write.
9. Remove inline `eslint-disable` directives (move the exception to the app's `eslint.config.js`) and move files sitting directly under `src/` into a layer.
10. A product that edited `harness-hygiene-baseline.json` moves its records to `harness-hygiene-baseline.product.json`.
11. A product that renders PDFs adds chromium to its own api image; a product with fire-and-forget work inside a transaction moves it out.
12. `pnpm install` — the lockfile gains `packages/api-client` dev dependencies.
13. `pnpm check && pnpm test && pnpm test:int` — fix new findings from `module-boundaries`, `authz-coverage`, `error-namespace`, `transactional-coverage`, `idempotency-coverage` (mark each mutating route of a product module `@Idempotent` or `@NotIdempotent("<reason>")`), the contract snapshot and the transaction errors (`TransactionOptionsConflictError`, `TransactionRollbackOnlyError`, `NonTransactionalInTransactionError`); `HYGIENE_BASELINE=write pnpm test apps/api/src/shared/test/hygiene` only if the hygiene spec reports unrecorded product specs.
14. `pnpm test:coverage && pnpm coverage:floor` — cover any file under the per-file floor, or as a last resort add a commented entry to `ALLOWLIST` in `scripts/coverage-per-file.mjs`.

## v7.2.0

The generated client stops lying about nullable array items, design proposals can import any web dependency and retire themselves when a run closes, ADRs can record their rationale, and the harness gates trust exit codes. `identity` 4.0.2 keeps accents in avatar file names.

### Changes

1. **Nullable array items in the generated client (#59).** `@kubb/plugin-ts@3.18.3` dropped `nullable` on array items (`string[]` for `z.array(z.string().nullable())`); a pnpm patch (`patches/@kubb__plugin-ts@3.18.3.patch`, `pnpm.patchedDependencies` in the root `package.json`) types them as `(T | null)[]`. Zod and React Query output are unchanged. A future `@kubb/plugin-ts` bump must re-check the bug and drop or redo the patch.
2. **Proposals import any web dependency (#56).** A `proposal-deps` Vite plugin (`.storybook/proposal-deps.ts`, wired into `.storybook/main.ts` and `vitest.proposals.config.ts`) resolves a `.ca-plans/**` proposal's bare imports from the web app's `package.json`, so a draft composes the app's icon library instead of redrawing it.
3. **A finished run retires its proposal (#55).** ca-full-cycle closeout deletes `.ca-plans/<slug>/design/*.stories.tsx` at run-level Done (last segment of a segmented run; `AC-*.png` stay), and the new `proposal-retired` hook blocks a run-level `Status: Done` while a proposal is still on disk.
4. **The QA retro ledger fires on real plans.** `qa-retro-ledger` matched only `Status: Done`; plans write `**Status:** Done`, so the retro check never ran. It now matches both.
5. **ADRs are records (#58).** `docs-stay-lean` exempts `docs/adr/**` from the rationale-prose block and the 80-line cap; `docs/adr/README.md` stays under the rule.
6. **Gate verdicts come from the exit code (#57).** The agent-harness skill lists `prettier`, `eslint` and `lint` in rtk's `exclude_commands` (rtk had printed success on failing gates) and tells verifiers to re-run with `rtk proxy <cmd>` on any text/exit mismatch. Each machine's rtk config needs the same three entries.
7. **`design:catalog` summary (#54).** A JSDoc on an exported prop type or interface is no longer taken as the component summary; the declaration named by the story's `component:` wins.
8. **`identity` 4.0.2 (ADV-20261214-01, #61).** Both avatar upload interceptors pass `defParamCharset: "utf8"` to multer, so `ação.png` is no longer stored as `aÃ§Ã£o.png`.

### Child migration steps (copier update from v7.1.0)

1. `pnpm install` — applies the `@kubb/plugin-ts` patch.
2. `pnpm contract` — regenerates `packages/api-client`: arrays of nullable items become `(T | null)[]`; commit the output and handle the new `null` where front-end code assumed none.
3. `pnpm platform status` — a product with `identity/single-tenant` below 4.0.2 sees ADV-20261214-01; port 4.0.2 with the `port-module-update` skill.

## v7.1.0

Product business migrations get a generator and a guard: `pnpm --filter api db:generate:product <name>` numbers them in the `1000+` range, and the journal check rejects a new migration outside the kernel, catalog-entry and product ranges. The kernel's own specs stop going red when the product fills its documented slots (routes, web pages, access profiles), `module add` works in a fresh worktree without `.env`, and the harness no longer kills background integration runs. `identity` 4.0.1 fixes two of its specs.

### Changes

1. **`db:generate:product` and the migration range rule (#46).** `apps/api/src/db/generate-product.ts` runs `drizzle-kit generate --name <name>`, then renames the new `.sql` and its journal `tag` to the next free `1000+` number (`idx`, `when` and snapshots untouched). `db:check:journal` (`check-journal.ts`) rejects a migration not yet on origin's default branch whose tag is neither `NNNN_kernel_*`, a catalog-entry migration recorded in `.platform-modules.lock`, nor numbered `>= 1000`; history already on the default branch is never renamed. `docs/dev/template.md` § Migrations names the command.
2. **RULE C scans only platform-owned web paths (#49).** `module-boundaries.spec.ts` checks `app/`/`_app/` minus the product slots (`product-routes.tsx`, `product-shell.tsx`, `register.ts`), `shared/{config,lib,store,test}`, the template-shipped home/error/not-found pages and the Next root files. A product page, `shared/ui` or `product-routes.tsx` naming `identity` no longer fails the api suite.
3. **Kernel router test isolated from the product slot (#48).** `apps/web/src/app/router/router.test.tsx` mocks `./product-routes`, so registering a product route no longer turns it red.
4. **Stylesheet guard tightened.** `apps/web/src/shared/test/styles.test.ts` fails any element rule outside an `@layer` in `app/styles.css`, not only universal selectors.
5. **`module add` seeds a missing `.env` (#45).** When `apps/api/.env` is absent, `scripts/platform/lib/apply.mjs` copies `.env.example` before appending the entry's keys, so the contract step passes kernel env validation.
6. **The dev-server sweep spares integration runs (#47).** `.claude/hooks/lib/dev-servers.mjs` matches only the `vitest` executable token, so `vitest run --config vitest.integration.mts` (`test:int`, `test:e2e`, `test:db`) is no longer killed at SubagentStop.
7. **Feedback drafts can cite the kernel db files.** `PLATFORM_PREFIXES` in `scripts/platform/lib/commands/feedback.mjs` lists `drizzle.config.ts`, `check-journal.ts`, `generate-product.ts` and `migration-ranges.ts`; `db/schema.ts` stays product-owned.
8. **`identity` 4.0.1 (ADV-20261210-01, ADV-20261210-02).** The profiles parity spec and the access-catalog e2e assert against `BASE_ACCESS_PROFILES` + `PRODUCT_ACCESS_PROFILES` (#53); the anti-enumeration e2e reads the session cookie name from the app config and proves its matcher on a successful login (#52). Tests only.
9. **ADV-20260825-05 ignores comments (#51).** Its `detect` drops comment lines before matching `birth_date`, so an install that is already fixed reports not affected.

### Child migration steps (copier update from v7.0.0)

1. `pnpm --filter api db:check:journal` — a business migration not yet on the default branch and numbered below `1000` now fails: rename its `.sql` and journal `tag` to the next free `1000+` number, or regenerate it with `pnpm --filter api db:generate:product <name>`.
2. `pnpm platform status` — a product with `identity/single-tenant` below 4.0.1 sees ADV-20261210-01/-02; port 4.0.1 with the `port-module-update` skill.

## v7.0.0

Breaking: the kernel gets leaner and safer. Object storage moves into the `attachment` entry, Redis becomes optional and the rate limiter never fails open, `identity` 4.0.0 throttles login on failures only (a third party can no longer lock a known account), the Next shell gains product seams, and the harness drops the second feature pipeline and its telemetry hooks. Update the kernel and the installed entries in the same step.

### Changes

1. **`no-raw-ui` ignores URL fragments (#42).** A string that is the value of an object property keyed `href`/`to`, or of a JSX attribute or property named `*Href`, is no longer reported as a literal color (`{ href: "#feed" }`, `<Nav itemHref="#feed" />`); `{ color: "#feed" }` is still reported.
2. **Second pipeline and telemetry removed.** `ca-spec-driven`, the `spec-worker`/`spec-verifier` agents, the `delegate-to-subagent`, `dispatch-log` and `subagent-model-required` hooks, `pnpm dispatch:report` and `pnpm tokens:report` are gone; `wave-plan-check` keeps two rules and only reads `.ca-plans/*/plan*.md`. `ca-full-cycle` is the one feature pipeline.
3. **`@platform/api-client` has no root export.** `src/index.ts` and the `.` export are gone; import by symbol subpath.
4. **`/docs` follows `DOCS_ENABLED` only.** `shouldMountDocs` is `env.DOCS_ENABLED` in every `NODE_ENV`; dev and staging lose `/docs` unless the flag is set.
5. **Maintenance `lockId` 9 is reserved** for `processed-events.purge` (next to `outbox-dead.purge` on 6).
6. **The migration runner (`db:migrate:run`) takes a `pg_advisory_lock`**, so concurrent deploys migrate one at a time.
7. **Compose ports bind to `127.0.0.1`.**
8. **`outbox:replay` refuses redacted events:** replaying one event id throws `RedactedReplayError`; the bulk replay skips them.
9. **`module add --rollback` is guarded:** it refuses while dependents are installed or the entry's files were edited.
10. **Object storage leaves the kernel (breaking).** `shared/infra/storage` (the `OBJECT_STORAGE` port, the S3-compatible and null adapters, `StorageModule`, the `STORAGE_*` config) moves into `attachment` 4.0.0 (`domain/ports/object-storage.port`, `infrastructure/storage/`, `attachment.config.ts`). `AppModule` no longer imports `StorageModule` and the kernel `.env.example` drops the `STORAGE_*` block, which the entry declares in its `module.json`. The storage 503 `type` becomes `<base>/attachment/storage-unavailable` (ADV-20261202-04).
11. **`REDIS_URL` is optional.** Without it `REDIS_CLIENT` is `null`, `RATE_LIMITER` is the per-instance in-memory window (capped at 50k keys; on overflow it evicts an expired or unsaturated key among the 64 oldest and drops a saturated one only when all of them are saturated, so a flood of new keys rarely resets a ceiling: still weaker against distributed attacks, run Redis for multi-instance or exposed deploys) and boot logs one `redis.not_configured` warning in production. When set, `rediss://` is still required in production unless `REDIS_ALLOW_PLAINTEXT=true`.
12. **The rate limiter never fails open (security, breaking).** When Redis is configured but erroring, every key falls back to the in-memory window with the same limit and window, per instance; before, keys without `critical` were let through unlimited. The `critical` option is removed from `RateLimiter.consume`, `@RateLimit` and `RateLimitConfig` (`RateLimitOptions` is gone).
13. **`identity` 4.0.0 stops passing `critical` (ADV-20261202-05)** so every limited route (27) keeps a ceiling; 19 of them used to fail open during a Redis outage; the parity spec asserts that every unauthenticated auth route declares a rate limit. **`notification` 3.2.0 runs without Redis (ADV-20261202-06):** without a client `REALTIME_PUBLISHER` is `LocalRealtimePublisher` (SSE nudge to the current instance only) and the Redis subscriber is skipped.
14. **Next shell seams.** `src/_app/product/seams.tsx` exports `registerProductProviders(Component)` and `registerAppGuard(Component)`; the product-owned `src/_app/product/register.ts` (`_skip_if_exists`) is where they are registered, so installed entries stop overwriting platform files. `AccessGuard`, `access-slot.tsx` and `resolveRouteAccess` are removed; `AppProviders` mounts `QueryClientProvider > ProductProviders > CrossTabLogout > AppGuard`. `env.ts` is simplified (behavior unchanged) and Storybook component docs match web-vite. A parity test keeps the files shared by web-vite and web-next byte-identical.
15. **Kernel hygiene.** A second access decorator on one handler or class (`@Public` + `@RequirePermission`…) throws at class definition and `authz-coverage` fails `@MachineToMachine` on a non-`@Public` route. Maintenance jobs and the outbox dispatcher drain in `beforeApplicationShutdown` with a 10 s bound, before the pool closes. The problem-details `type` host lives in `errors/problem-type.ts` (`PROBLEM_TYPE_BASE`, `problemType`). `main.ts` no longer sets global `rawBody: true` nor the 30-minute `requestTimeout` (`attachment` 3.1.3, included in 4.0.0, sets it itself); `/v1` versioning is defined once in `src/versioning.ts`. The dead `weekly-slot.ts` and `set-equal.ts` are removed.
16. **`identity` login throttle (ADV-20261202-09, ADV-20261202-12, security, behavioural).** Only failures count, in three buckets: per IP+account (`LOGIN_ACCOUNT_IP_MAX_FAILURES`=10), per IP (`LOGIN_IP_MAX_FAILURES`=100) and a soft per-account ceiling over all IPs (`LOGIN_ACCOUNT_MAX_FAILURES`, default 10 -> 100), so a single IPv4 address (or IPv6 /64, which is what the IP keys group by) can no longer lock a known account; failures spread over many networks past the ceiling still lock it until the window passes. Success resets the account and IP+account buckets; the IP bucket is only read on entry and consumed on a failed password. `RateLimiter` gains `peek` (read without consuming). A tripped bucket answers `401` like a wrong password (dummy verify, no `429`, no `Retry-After`).
17. **`identity` hardening (ADV-20261202-09).** `CsrfGuard` requires the double-submit on `@Public`/`@OptionalAuth` mutations when a session is resolved. Boot refuses `COOKIE_SECURE=false` in production or with `COOKIE_SAMESITE=none`, `CSRF_SECRET` equal to `PASSWORD_PEPPER`, and the `troque-por` placeholders in production.
18. **`identity` web (ADV-20261202-10, breaking).** `IDENTITY_ROUTE_ACCESS` becomes `identityRouteAccess(ROUTES)`, keyed by the app's route paths (`VITE_ROUTE_*`); `sessionKeys` reuses the Kubb keys (`getSessionQueryKey`, `listDevicesQueryKey`) and `sessionKeys.all` is gone. The README's Next recipe uses `registerAppGuard` and `src/entities/identity/react/app-guard.tsx`, failing closed on paths missing from `ROUTE_ACCESS`.
19. **Migration lock on a dedicated client.** `db:migrate:run` takes its advisory lock on a pg client outside the pool, so it no longer deadlocks with `DATABASE_POOL_MAX=1`. Idempotency reclaims an orphaned `in_progress` row only after `HTTP_REQUEST_TIMEOUT_MS` (30 min) plus 5 min, so a running request is no longer re-executed by a retry.
20. **Harness.** The `backend-protocol` hook no longer accepts `txManager.run`/`txm.run` as a use-case transaction marker, matching `transactional-coverage`. Lint messages cite the current Golden Rule numbers, docs drop references to deleted hooks and agents, the catalog README points at `module.json`, and markdown changed since v5.0.0 is formatted.

### Child migration steps (copier update from v6.0.0)

1. A product with a live `.specs/` folder (ca-spec-driven runs): finish or archive it; nothing reads it anymore, copier leaves it untouched, and new work goes through `ca-full-cycle` (`.ca-plans/`).
2. A product importing from bare `@platform/api-client` switches to the symbol subpath imports.
3. A product that relies on `/docs` in dev or staging sets `DOCS_ENABLED=true` there.
4. A product with a custom maintenance job on `lockId` 9 moves it to a free id.
5. A product whose tooling published compose ports beyond loopback must expose them explicitly in its own override.
6. Re-emit a redacted event from its owning flow instead of replaying it; `outbox:replay` now refuses it. Run `module add --rollback` only after removing dependents and discarding local edits to the entry's files; it now refuses otherwise.
7. Update the entries in the same step as `copier update`, with the `port-module-update` skill: `attachment` (4.0.0), `identity` (4.0.0) and `notification` (3.2.0). Older entry versions do not compile against the v6 kernel. `identity` 4.0.0 is a major bump (its web exports changed, ADV-20261202-10), so `tag`, `audit`, `professional` and `attachment` widen their `identity` range to `>=3.0.0 <5.0.0` (`tag` 3.1.2, `audit` 3.1.2, `professional` 1.1.2, `attachment` 4.0.0); updating them is optional.
8. Object storage: product code that imported `shared/infra/storage/object-storage.port` or `storage-unavailable.error` can no longer reach them (the attachment domain is not importable across modules and `OBJECT_STORAGE` is no longer exported): use `AttachmentFacade`, or own an adapter in the product; remove any import of `StorageModule`. Keep `STORAGE_*` in every environment's `.env` while `attachment` is installed; copier removes them from the kernel `.env.example`, so re-add them from `catalog/attachment/module.json` if you want them listed. Front-end code that matched the storage 503 by the slug `service-unavailable` must also match `attachment/storage-unavailable`.
9. Redis: keep `REDIS_URL` set in every environment that runs more than one API instance; without it rate limits and the realtime nudge apply per instance only. A single-instance deploy may drop it and accept the production `redis.not_configured` warning.
10. Remove `critical` from the product's own `@RateLimit({...})` and `rateLimiter.consume(...)` calls; it no longer type-checks.
11. If the product verifies webhook signatures, enable the raw body in `bootstrap.product.ts` (`app.useBodyParser` with `verify`); the kernel no longer sets `rawBody` globally. If long uploads are served without `attachment`, set `server.requestTimeout` in `bootstrap.product.ts`.
12. If product code stacks two access decorators on one route, keep only one; it now throws at boot.
13. Env for `identity`: in production `COOKIE_SECURE=true`, no `COOKIE_SAMESITE=none` without Secure and no `troque-por` placeholders; in every environment, local `apps/api/.env` and `.env.example` included, `CSRF_SECRET` must differ from `PASSWORD_PEPPER` (v5 `module add` wrote the same example for both, so regenerate `CSRF_SECRET`), or the API fails at boot. Frontends that treated a login `429` as "account locked" must stop: the three throttle buckets answer `401` (the per-IP route limit of 30/min still answers `429` with `Retry-After`). Review `LOGIN_ACCOUNT_MAX_FAILURES` (default rose from 10 to 100), `LOGIN_ACCOUNT_IP_MAX_FAILURES` and `LOGIN_IP_MAX_FAILURES` if you override limits.
14. Web: replace `IDENTITY_ROUTE_ACCESS[...]` with `identityRouteAccess(ROUTES)[...]` and any `sessionKeys.all`. Next products that edited `src/_app/layout/access-slot.tsx`: move the guard into a component registered with `registerAppGuard` in `src/_app/product/register.ts` (also `registerProductProviders`, `registerUnauthorizedExemption` from `@/_app/config/unauthorized`), and stop importing `AccessGuard`.
15. A use case that relied on `txManager.run(...)` as its only transaction marker must declare `@Transactional`, `@ReadOnly` or `@NonTransactional("reason")`.

## v6.0.0

Breaking: products get a release model (issue #34). Work lands on `develop`, a push there builds the images and redeploys staging, and `pnpm release` promotes `develop` to `production`, which tags, retags the same images and redeploys production. The web image no longer bakes the API URL: it is read at container start, so the same image moves across environments. A product that deploys from `main` or sets the API URL as a build arg must follow the steps below.

### Changes

1. **Branch model.** `develop` is the default branch, `production` is fast-forwarded by `pnpm release` (`scripts/promote.mjs`: previews commits and the bumped version, `--dry-run` prints only). `pnpm changelog:preview` shows the unreleased notes. The hooks and skills resolve `develop` as a default branch candidate.
2. **Workflows.** The template's own tag workflow is now `template-release.yml` (not shipped). Products get `ci.yml` (`unit` on PR and push; on push `develop`: images `ghcr.io/<owner>/<repo>-{api,web}:sha-<commit>` + `:staging`, then the staging redeploy), `full-suite.yml` and `release.yml` (full suite, git-cliff tag `vX.Y.Z`, `:vX.Y.Z` + `:production` from the same digest, production redeploy, GitHub Release, `CHANGELOG.md` commit on `develop`). `cliff.toml` and the `git-cliff` devDependency ship with the kernel.
3. **Web runtime env (both stacks).** `public/env.js` defines `window.__ENV__`; the container start writes it from `VITE_API_URL` (Vite) or `NEXT_PUBLIC_API_URL` (Next) and exits non-zero when it is unset. The API URL build arg is removed; `APP_NAME` / `APP_LOCALE` stay build args.
4. **api image reports its commit.** `GIT_SHA` build arg becomes `SERVICE_VERSION`, so `/health` returns the image's commit; the deploy steps poll it.
5. **pre-push** runs migrations → typecheck → lint → harness. `test:coverage` runs in the release full suite.
6. **Docs.** `docs/dev/deploy.md` § Deploy flow has the stage table, variables and secrets; dev-workflow § Gates follows.
7. **Storybook theme seams (#37).** `.storybook/preview.product.tsx` may export `productParameters`, deep-merged over the template's (so `docs.theme` works next to `docs.page`); a new `.storybook/manager.product.ts` sets the manager theme. Both ship as no-ops under `_skip_if_exists`; decorators-only seam files keep working.
8. **design-catalog summaries (#38).** A component's summary comes from the JSDoc of an exported declaration or one named in an `export { … }` list, and never spans two comments.
9. **Portable run-log `mktemp` (#39).** Agents and skills create run logs with `mktemp "${TMPDIR:-/tmp}/<name>.XXXXXX"` (GNU and BSD), so a failed `mktemp -t` no longer leaves a stray `.log` at the cwd; a harness test guards the pattern.

### Also in this release

Fixes for the defects products reported against v5.0.0, plus two web shell seams. A product gets its own app shell and home screen without editing platform files, and local `.env*` files no longer turn the web tests red.

1. **Web shell seams (#22).** `registerAppLayout(component)` and `registerHomePage(component)` in `apps/web/src/app/router/shell.tsx` (Vite), registered before `createAppRouter` like `registerAppGuard`. The layout wraps `/inicio` and every `productRoutes` entry. The Next stack keeps its `ProductShell` layout slot; its home page has no seam yet.
2. **Web tests ignore local env files (#25, #33).** The web Vitest config sets `envDir: false`, so a `VITE_APP_NAME` in `apps/web/.env.local` no longer fails the shell tests or the pre-push `test:coverage`.
3. **`router.test.tsx` asserts kernel invariants only (#23).** Kernel route ids by containment and a valid `staticData.access` on every route; product routes no longer break it.
4. **Web images get the app name and locale (#26).** Both web Dockerfiles forward `VITE_APP_NAME` / `VITE_LOCALE` (Next: `NEXT_PUBLIC_APP_NAME` / `NEXT_PUBLIC_LOCALE`). A Vite plugin fills an unset or empty value in `index.html` from `shared/config/app-defaults.ts`, so no image serves a raw `%VITE_…%`. `docs/dev/deploy.md` lists both args.
5. **Stylesheet resets are layered (#21).** The hand-written resets in `src/app/styles.css` sit in `@layer base`, so Tailwind v4 margin utilities apply. `styles.test.ts` fails on an unlayered universal-selector rule or an `@source` that does not resolve.
6. **`.ca-plans` `@source` depth (#20).** The docs now give `@source "../../../../.ca-plans";` (repo root, from `src/app/styles.css`); v5.0.0 gave one level short.
7. **Proposal titles read as names (#24).** `Proposals/<Run label>/AC-<nn> · <screen> · <state>`, with the label from a `Label:` line in the brief. `Design:` and `Design ref:` cite `.ca-plans/<slug>/design/proposal.stories.tsx` (`#AC-<nn>`).
8. **Catalog entry tags are lightweight (#19).** `cut-entry-tags.mjs` no longer annotates them, so `git describe --tags` (what copier records as `_commit`) yields the annotated `vX.Y.Z` on a shared commit. `pnpm platform status` warns on a `_commit` that is not a version tag; `template-update` and `template-updater` check `_commit` after each cycle.
9. **`advisory detect` ignores comments (#29).** A pattern that matches only inside a TS/JS comment no longer reports "affected".
10. **`module add` works in a worktree (#30).** The contract step gets placeholder env for any missing variable; nothing is written to disk.
11. **`identity/single-tenant` 3.1.3, tests only (#28, #32).** Specs cover the master bootstrap seed's idempotence (one master row, a changed password survives a second run) and the reset-password outcome (old password 401, new 200). No behavior change.
12. **`module` usage errors and the adopt nudge (#35, #36).** `pnpm platform module add|adopt|update` without a name prints the usage and exits 2 (it used to report an unreachable catalog, exit 3). The `pending-advisories` hook and `pnpm platform status` suggest `module adopt` only when `apps/api/src/modules/` holds a vendored entry and the lock has none; `status --json` `advisories.noLock` follows the same rule.
13. **Harness text.** `platform-feedback` has no per-task filing cap; findings with one root cause are one issue (#31). The `testing` skill homes module-specific api e2e specs in `apps/api/src/modules/<name>/__e2e__/` (#27).

### Child migration steps (copier update from v5.0.0)

1. Create `develop` from `main` and `production` from `develop`; set `develop` as the repository's default branch.
2. Repository variables (all optional): `CI_RUNNER`, `IMAGE_PLATFORMS`, `APP_NAME`, `APP_LOCALE`, `STAGING_HEALTH_URL`, `PRODUCTION_HEALTH_URL`. Repository secrets: `STAGING_DEPLOY_WEBHOOK`, `PRODUCTION_DEPLOY_WEBHOOK`.
3. Allow the repository's workflows to write packages on GHCR (Settings → Actions → Workflow permissions, and the `-api` / `-web` package access).
4. Point the staging and production deploy at `:staging` and `:production` of the GHCR images; drop any build of `main` from the host orchestrator.
5. Give the web container the API URL at runtime (`VITE_API_URL` or `NEXT_PUBLIC_API_URL`) and stop passing it as a build arg.
6. Tag the current production commit `v0.1.0` (or your last version) so git-cliff computes the next bump from it.
7. If a local `lefthook-local.yml` or script relied on `test-coverage` in the pre-push, run `pnpm test:coverage` on its own.
8. If `.copier-answers.yml` records `_commit: catalog/<entry>@x.y.z`, rewrite it to the `vX.Y.Z` you updated to (#19).
9. If the app stylesheet has `@source "../../../.ca-plans";`, make it `@source "../../../../.ca-plans";`.
10. Move any unlayered resets the product added to `src/app/styles.css` into `@layer base`.
11. Open UI runs: add a `Label:` line to the brief and retitle the proposal stories to `Proposals/<Run label>/…`.
12. If the product edited `router.test.tsx` to admit its routes, take the template version.
13. A product that wrapped its screens in a pathless layout inside `productRoutes` may move that shell to `registerAppLayout`.

## v5.0.0

The Design System now lives in the repo: Markdown brand book and one `.md` per component, rendered by Storybook, instead of a generated bundle on a designer's canvas. Every UI run shows its new screens as Storybook proposals at the brief gate, built from the product's real components. Products with a UI kit must add the component docs before `pnpm test` is green again.

### Changes

1. **Storybook renders the docs.** `Design System/Overview` shows `docs/design/**/*.md` (README first) and each `UI/` and `Widgets/` docs page shows its sibling `.md` above props and stories (`apps/web/.storybook/{component-docs-page,design-system-docs}.tsx`, both stacks).
2. **Stricter coverage guard.** `stories-coverage.spec.ts` now requires a story for `widgets/<slice>/ui` components and a sibling `.md` for every `shared/ui` and widget component.
3. **`pnpm design:catalog`** writes `docs/design/catalog.md` (one line per `UI/`, `Widgets/`, `Layouts/` entry); a spec fails `pnpm test` naming the command when it is stale. Not shipped: the product generates it.
4. **Lint rule `platform/no-raw-ui`** flags raw `button|input|select|textarea` and literal colors outside `shared/ui`; inactive until `shared/ui` holds a component. The kernel's own `pages/{error,not-found}` (Next: `_pages/`) are exempt, so adding a kit never turns platform files red.
5. **Proposals.** `.ca-plans/<slug>/design/*.stories.tsx` is listed under `Proposals/`; `pnpm design:proposals` fails when one throws. The `design-loop` skill and the `ca-full-cycle` hooks follow it; no canvas, no publish.
6. **Removed:** `scripts/design/`, `pnpm design:build`, `.design-system/`, the DS URL line in `docs/design/README.md`.
7. **`kernelRange` is gone from catalog manifests.** The schema, the manifest validation, `module add` and `catalog:lint` no longer read it; `dependsOn` ranges are unchanged. The six entries each took a patch bump with a CHANGELOG line ("`kernelRange` removed from `module.json`; no functional change."). Exit code `8` is retired and never reused.
8. **`release.yml` cuts the catalog entry tags (#18).** After `vX.Y.Z`, the `tag` job runs `scripts/platform/cut-entry-tags.mjs --sha <sha> --push` and creates every missing `catalog/<entry>[-<variant>]@<version>` on the release commit; existing tags are skipped. The script ships to products and is a no-op there. A re-run of the tag job fails at the existing kernel tag: run `node scripts/platform/cut-entry-tags.mjs --sha <sha> --push` by hand.
9. **`pnpm platform status` lists stale entries (#18).** One `entries:` line names each installed entry whose lock is below the catalog at the product's kernel tag and points to the `port-module-update` skill; no line when none is behind. `template-update` step 3 starts from it.
10. **Two products' compose stacks run side by side (#16).** `docker-compose.yml` drops `container_name` (Compose namespaces by project name) and reads host ports from `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT` / `API_HOST_PORT` in the root `.env` (defaults 5432 / 6379 / 3000); the api container pins `PORT=3000`. The next `docker compose up` recreates the containers under Compose's names; the named volumes keep the data. `docs/dev/local-environment.md` documents the override.

### Child migration steps (copier update from v4.3.0)

1. Delete the local `.design-system/` folder.
2. Remove the "Design System URL" line from `docs/design/README.md` and fill the new sections (concept, logos, color and type, voice, layout, golden rules); that file is yours, copier does not touch it.
3. If the product has a UI kit, add a sibling `.md` to every `shared/ui` and `widgets/<slice>/ui` component (when to use, when not, variants and states, content and a11y, do/don't) and a story to every widget component.
4. Run `pnpm design:catalog` and commit `docs/design/catalog.md`.
5. If the product runs Tailwind v4, add `@source "../../../.ca-plans";` to the app stylesheet (path relative to it) so proposal classes render.
6. Fix `pnpm lint` findings from `platform/no-raw-ui`: raw elements and literal colors move into `shared/ui` or tokens.
7. Run `pnpm platform status` and port each entry on its `entries:` line through the `port-module-update` skill; entries need no `kernelRange` edit.

## v4.3.0

Cutting a template version is one command and one CI run. The release no longer starts from a marker commit that froze `main` until the tag existed: `release.yml` is dispatched for one commit, gates it and tags that exact commit, so `main` keeps moving meanwhile. For a product nothing changes in how it updates; its harness loses the release-lease hook and its CI runs on every push.

### Changes

1. **`release.yml` runs on `workflow_dispatch` (template-only).** Optional `sha` input (empty = `main`'s head); a new `resolve` job refuses a commit not on `origin/main` and reads the version from the changelog's top section at that commit; every gate job checks out that sha and `tag` cuts `vX.Y.Z` on it. One release at a time through `concurrency: release`; a duplicate dispatch stops at the preflight's tag-exists check.
2. **`pnpm platform release [--push]` dispatches instead of committing a marker.** No version argument (the changelog decides), no `--status`/`--abort`/`--force`: it checks template + `main` + clean tree, fetches, runs the preflight, pushes `main` only with `--push`, then `gh workflow run release.yml -f sha=<HEAD>`. Exit `12` is now `DISPATCH_FAILED`; exit `13` (`RELEASE_LOCKED`) is gone.
3. **The release lease, the freeze and the marker are deleted** — `scripts/platform/lib/release-lease.mjs`, `lib/release-marker.mjs`, `release-freeze-guard.mjs` (and its `lefthook-local` pre-push entry), `.claude/hooks/release-coordination.mjs`, `docs/platform/release-coordination.md` (AD-041 supersedes AD-039).
4. **New `PreToolUse` hook `release-guard`.** In the template only (silent without `catalog/`), blocks a hand-made `vX.Y.Z` tag, a tag push and `gh release create`; catalog entry tags are untouched. `PLATFORM_RELEASE_GUARD_OFF=1` disables it.
5. **`ci.yml` runs on every push.** The `detect` job lost the `if` that skipped a `chore(release):` push to `main`.
6. **New `template-release` skill (template-only)** — semver choice, the changelog section format, dispatch, watching the run, recovery from a red run.

### Child migration steps (copier update from v4.2.0)

None — copier update is enough.

## v4.2.0

Agents file what they find. A bug or improvement an agent confirms while working, outside the task at hand — in the code or in the workflow itself — becomes an issue on its own, with no approval: the product's tracker for product code, the template repository for platform code. The kernel takes four fixes reported from a product (#12, #13, #14, #15). It also gains a design loop: Storybook in the web app, stories as tests, a Design System generated from them and a `design-loop` skill that ties the designer's canvas to the `ca-full-cycle` run; the catalog does not move.

### Changes

1. **`creating-issues` § Mode C — found while working.** No interview, no draft for approval, no size question: confirmed (`file:line` or command output), outside the task, duplicate check first (comment on the equivalent instead), `agent-found` label (created on first use, `issue-tracker` § Labels), at most 3 per task, cited as `#<n>` in the final reply. A run's Out of Scope / Deferred Ideas stay the user's ledger, never filed.
2. **`platform-feedback` files upstream by itself.** `pnpm platform feedback <draft> --submit` runs `gh issue create` (or `gh issue comment <n>` with `--comment <n>`) only after the draft passes; the validator now also blocks the product's identity (`project_name`, `project_slug`, `github_repo`, `root_domain`, `app_domain` from `.copier-answers.yml`) because the upstream is public. New exit code `15` (`FEEDBACK_SUBMIT_FAILED`): nothing was sent.
3. **Subagents report, the orchestrator files.** Worker, Reviewer and Verifier returns gain a `Findings:` line (`ca-full-cycle`, `ca-spec-driven` cards); the orchestrator files each one after the wave's gate and lists the issues in the closeout.
4. **New `Stop` hook `findings-filed`.** Re-opens the turn once when the reply parks a problem for later ("fora do escopo", "pré-existente", "out of scope", "follow-up"…) with no `#<n>`; `PLATFORM_FINDINGS_OFF=1` disables it. Router row in `AGENTS.md`.
5. **Idempotency fingerprint covers the query string (#13).** `hashRequest` adds the parsed query, keys sorted, so two calls that differ only by a query parameter under one `Idempotency-Key` get the `422` mismatch instead of each other's replay. Added only when non-empty: keys stored before the deploy keep replaying.
6. **`GET /health` reports the running version (#14).** Body is `{"status":"ok","version":<SERVICE_VERSION>}` (`LivenessResponseDto`, in `openapi.json` and the generated client); still pure liveness, `/ready` unchanged. `SERVICE_VERSION` now defaults to `unknown` instead of `0.0.1`, for `/health` and the OTel `service.version` alike.
7. **A connection Postgres kills no longer crashes the API (#15).** `ApplicationPool` listens for `error` on the pool (idle clients) and on each checked-out client (attached on acquire, removed on release), so a backend killed mid-checkout (`25P03` idle-in-transaction timeout, `pg_terminate_backend`, failover) fails only the request that held it, as a rejected query; the release forwards the error so pg-pool destroys the client. Log events: `pg.pool_error` (error, from `DatabaseConnection`) is gone; it is now `db.pool_idle_client_error` and `db.pool_client_error` (warn, `errName`/`code` only).
8. **A working dev seed: `pnpm --filter api db:seed` (#12).** The kernel declares `db:seed` → `src/db/seed.ts`, which discovers every installed entry's `src/modules/<module>/testing/seeds/run.ts` at runtime (no import, so RULE C holds) and runs each in its own process, in module-name order, stopping at the first failure. It refuses `NODE_ENV` other than `development`/`test` and exits 1 naming the searched path when no installed entry ships a dev seed. The runners stay under `testing/`, outside the production entrypoint's `dist/modules/*/seeds/` glob.
9. **`feedback --submit` cleans up after itself (#12).** Once the issue is filed or the comment posted, the draft and its `.issue.md` are deleted and the URL is printed on stdout as the only result (`--json` reports `url` and `removed`); any failure keeps both files.
10. **`pnpm platform --help` (#12).** `--help`, `-h`, `help` and a bare `pnpm platform` print the usage with every command and exit 0.
11. **Storybook in the web app (Vite and Next).** `storybook` and `storybook:build` scripts, a preview that loads the app's styles, a `QueryClient` and MSW, and one story per page. `preview.product.tsx` (in `.storybook/`) is the product's no-op seam; `docs/design/README.md` is the product's Design System README. Both are `_skip_if_exists`. See `docs/dev/storybook.md`.
12. **Stories are tests.** `stories.smoke.test.tsx` renders every story in `pnpm test`; `stories-coverage.spec.ts` fails when a `shared/ui` file or a page has no sibling `*.stories.tsx`. Stories are excluded from the coverage floor. An interactive story carries a `play` (the error page story clicks "Tentar novamente" and checks `reset`), watched step by step in the Storybook Interactions panel; `pnpm test` and CI never run it.
13. **`pnpm design:build`.** Generates `.design-system/` (component bundle, `.d.ts`, one preview per `UI/<Comp>` story, tokens, README, `hashes.json`) from the stories and the app's styles; git-ignored, never committed.
14. **`design-loop` skill and `ca-full-cycle` hooks.** A UI brief gets a canvas and a `Design:` line, tasks get `Design ref:` and `Stories:`, the gates run the guard, and the closeout builds and publishes the Design System. `frontend-architecture` gains the Golden Rule that every `shared/ui` component and page has a story. Router row in `AGENTS.md`.
15. **CI builds Storybook.** `quality` builds the Vite app's Storybook, `smoke` the Next one; `template:smoke` builds it in the generated child.
16. **Template updates run in a `template-updater` agent.** New `.claude/agents/template-updater.md` executes the whole `template-update` skill in its own worktree and discarded context and returns a verdict (`DONE`/`UP-TO-DATE`/`NOT-A-CHILD`/`BLOCKED`) plus a compact report; the caller merges. The `template-behind` hook now tells the main window to dispatch it before other work; `subagent-model-required` requires its `model` (sonnet, opus only with `escalation:`) and lets it nest only `repo-scout`/`shell-runner`.

### Child migration steps (copier update from v4.1.0)

1. `copier update --trust`.
2. `pnpm install` — adds the Storybook, MSW and Vite dependencies of the web app.
3. `pnpm skills:sync` — links `.claude/skills/design-loop`; nothing else to create by hand, the first Mode C filing creates the `agent-found` label.
4. `pnpm harness:test` — the hook suite must be green.
5. `pnpm contract` — regenerates `openapi.json` and the client with the new `/health` body; commit the result.
6. `pnpm test` — the guard turns red for every `shared/ui` file or page without a sibling story and lists the exact paths; add the stories (`docs/dev/storybook.md`) until it is green.
7. `SERVICE_VERSION=<release>` per environment — the release being deployed (`docs/dev/deploy.md`); unset, `/health` says `unknown`.
8. `rg pg.pool_error` over alerts and dashboards — move each hit to `db.pool_idle_client_error` / `db.pool_client_error`.
9. `apps/api/package.json` gains `"db:seed": "ts-node src/db/seed.ts"`; a product that patched `db:seed` by hand to an entry's runner keeps the kernel line in the conflict. With `identity` installed, set `SEED_MASTER_PASSWORD` in `apps/api/.env` for a fixed dev password.

## v4.1.0

The Claude Code harness a child ported from a sibling repo comes back into the template, with its tests. Nothing in the kernel or the catalog moves.

### Changes

1. **New hooks.** `main-sync-guard` (+ `lib/main-sync.mjs`; default branch from `PLATFORM_MAIN_BRANCH` → `origin/HEAD` → `main`|`master`; also lefthook `post-commit`/`post-merge`), `heavy-run-guard` (+ `lib/heavy-runs.mjs`; Linux `/proc/meminfo` before macOS `memory_pressure`), `commit-no-stubs`, `claim-evidence` (Stop), `wave-plan-check` (back from v4.0.0; also `.ca-plans/<slug>/plan*.md`), `lib/shell-statements.mjs`.
2. **Dev-server cleanup is session-scoped** (`CLAUDE_CODE_SESSION_ID` via `/proc/<pid>/environ`): Linux tty `?`, the never-list matched by binary, and a candidate must be a JS runtime or docker — a shell that merely names vite's entry is never killed.
3. **Changed hooks.** `delegate-to-subagent` (statement split outside quotes/heredocs, `ENFORCED_AGENTS` = `spec-worker`/`spec-verifier`, `.specs/` free), `subagent-model-required` (four-agent guide, opus escalation-only), `comment-policy` (unsourced-narrative nudge), `dispatch-log` (fallback `~/.claude/<repo>-dispatch-log.jsonl`).
4. **Hook tests ship**: `.claude/hooks/__tests__/`, `pnpm harness:test`, pre-push `harness`.
5. **Agents and skills.** `ca-spec-driven` with `spec-worker`/`spec-verifier` returns beside `ca-full-cycle`; `ca-full-cycle` gains § 3.5 (QA retro + `LESSONS.md`); `repo-scout` returns VERIFIED / NOT FOUND / HYPOTHESIS; `creating-issues` drops the triage mode and the boilerplate area labels (`gh label list`); router rows for `ca-spec-driven`, `domain-modeling`, `creating-issues`; rendered docs name rendered paths, never `.jinja`.

### Child migration steps (copier update from v4.0.1)

1. `copier update --trust` — a product that already ported these files by hand takes the template side and keeps only its product-specific lines.
2. `pnpm skills:sync` — links `.claude/skills/ca-spec-driven`.
3. `lefthook install` — activates `post-commit`/`post-merge` (`prepare` also does it on the next `pnpm install`).
4. `pnpm harness:test` — the hook suite must be green.

## v4.0.1

Patch release: two fixes in the platform CLI's module-rollback path and one determinism fix
in the `identity/single-tenant` catalog entry's e2e spec (entry bumped to 3.1.1). No shipped
files move or disappear — `copier update` from v4.0.0 only touches `scripts/platform/**`.

### Changes

1. **`module add --rollback` leaves a valid zero-module schema.** `renderPlatformSchema()`
   now emits `export {}` when the last module is rolled back, so the child's `schema.ts`
   re-export no longer breaks (TS2306) and `pnpm contract` stays green.
2. **Rollback keeps `drizzle/migrations/meta/_journal.json` consistent.** The journal entries
   of the migration `.sql` files rollback deletes are removed with them; re-adding the same
   module no longer fails `db:check:journal`.
3. **`identity/single-tenant` 3.1.1.** The anti-enumeration e2e ("MESMO 429") injects a frozen
   clock into `InMemoryRateLimiter`, removing a Retry-After second-boundary flake; every
   assertion stays strict. Advisory `ADV-20260831-01` covers children that already vendored
   the entry.

### Child migration steps (copier update from v4.0.0)

1. `copier update` — only `scripts/platform/**` changes; nothing is deleted and no
   `pnpm skills:sync` re-run is needed.
2. `pnpm platform module list` — if `identity/single-tenant` shows as installed, port entry
   3.1.1 (the `port-module-update` skill) or apply advisory `ADV-20260831-01` by hand.

## v4.0.0

Three segments land together as one breaking release: the dev framework swaps from
`tlc-spec-driven` to `ca-full-cycle`; every guidance doc under `docs/agents/`, `docs/arch/`,
`docs/code-quality.md` and `docs/test/testing.md` becomes a skill under `.agents/skills/**`,
with `AGENTS.md.jinja` rewritten as a thin situation→skill router; and the template's own
decision log moves from `.specs/STATE.md` + `docs/adr/` to `.ca-plans/DECISIONS.md`, alongside
an English sweep of the shipped harness and a copier exclusion for `.ca-plans` itself. A
product generated before this release keeps working — the break is in what `copier update`
deletes and where the harness now points, not in the kernel's runtime contract.

### Changes

1. **Framework swap: `tlc-spec-driven` → `ca-full-cycle`.** `.agents/skills/tlc-spec-driven/`
   (SKILL.md, its orchestrator/worker/verifier cards, references and scripts) and
   `.claude/agents/{spec-worker,spec-verifier}.md` are gone; `.agents/skills/ca-full-cycle/`
   (SKILL.md, worker/wave-verifier/reviewer cards, research/plan/implement/review references)
   is vendored in their place and symlinked at `.claude/skills/ca-full-cycle`.
   `.claude/hooks/wave-plan-check.mjs` is removed, `specs-in-english.mjs` is renamed
   `plans-in-english.mjs`, and every hook or script that still named the old framework
   (`dispatch-log.mjs`, `subagent-model-required.mjs`, `delegate-to-subagent.mjs`,
   `dispatch-report.mjs`) is retargeted.
2. **Guidance docs → skills + router.** `docs/agents/{workflow,communication,harness}.md`,
   `docs/agents/README.md`, `docs/arch/{back,front}.md`, `docs/code-quality.md` and
   `docs/test/testing.md` are gone; their content now lives at
   `.agents/skills/{dev-workflow,communication,agent-harness,backend-architecture,
frontend-architecture,code-quality,testing}/SKILL.md`. `AGENTS.md.jinja` is rewritten as a
   ≤60-line router — identity, always-on non-negotiables, a situation→skill table — no inlined
   rule bodies.
3. **AD reset.** `.specs/STATE.md`'s still-active decision log (25 active + 4 accepted rows)
   migrates to `.ca-plans/DECISIONS.md`, numbering preserved, superseded rows left behind as
   history; `docs/adr/` is gone and its cross-refs across shipped skills, hooks, scripts and
   tests now point at the `.ca-plans/DECISIONS.md` convention.
4. **English sweep.** The two pt-BR skills (`.agents/skills/creating-issues/SKILL.md.jinja`,
   `.agents/skills/repo-discovery/SKILL.md`) and `release-coordination.mjs`'s user-facing
   strings are translated; the English-enforcement hook now also fires on
   `.agents/skills/**` and `AGENTS.md.jinja` edits, not just `.ca-plans/`.
5. **`.ca-plans` excluded from shipping.** `copier.yml`'s `_exclude` gains `.ca-plans`, next to
   the already-excluded `.specs`: a product's own run artifacts, decision log and lessons
   ledger are never part of what a fresh `copier copy` or `copier update` writes.

### Child migration steps (`copier update` from v3.2.0)

1. Clean `git status`, then `copier update` (or `copier update --vcs-ref v4.0.0`).
2. `copier update` deletes `docs/agents/*`, `docs/arch/*`, `docs/code-quality.md`,
   `docs/test/testing.md`, `docs/adr/` and the removed `tlc-spec-driven` cards and hooks
   (`.agents/skills/tlc-spec-driven/`, `.claude/agents/{spec-worker,spec-verifier}.md`,
   `.claude/hooks/wave-plan-check.mjs`). If the product edited any of the removed docs or
   cards by hand, move those edits into the corresponding skill (or a product decision
   record) before updating — copier flags the conflict.
3. `.specs/` stays untouched by copier (it always has) but is legacy now that the template's
   own decision log lives in `.ca-plans/DECISIONS.md` — archive it yourself, on your own
   schedule; this release never deletes it silently.
4. `pnpm skills:sync` — relinks `.claude/skills/**` against the new `.agents/skills/**` set,
   the vendored `ca-full-cycle` included.
5. The product now owns its own `.ca-plans/`, the same way it already owns `.specs/`: run
   artifacts, `DECISIONS.md` and `LESSONS.md` are the product's own and are never shipped
   back to the template.

## v3.2.0

A bug that escapes Implement and Review today leaves nothing behind: the QA round fixes the
instance and the pattern waits to be rediscovered. The ca-full-cycle skill (1.1.0) now closes
every escaped bug with a retro — root cause, a guard on the strongest layer the pattern admits
(type > test > static-guard > tripwire > lesson), and a line in the run tree's `LESSONS.md`
ledger, where a recurrence increments `hits` and escalates the guard a layer instead of producing
another document. This release ships the deterministic half of that contract.

### Changes

1. **`qa-retro-ledger.mjs` blocks an unretro'd close** (`.claude/hooks/qa-retro-ledger.mjs` —
   new, `.claude/settings.json`, `scripts/platform/__tests__/qa-retro-ledger-hook.test.mjs` —
   new): a write that sets `Status: Done` in a run's plan file is rejected while any QA Log
   finding line lacks its closing marker (`→ L-nn | brief-error | preference`), names a ledger
   entry that does not exist, or names one with no `guard:` field. The ledger and plan files are
   runtime artifacts created by runs, not shipped with the repo. Escape hatch:
   `PLATFORM_RETRO_OFF=1`.
2. **The hook-count guard moves to 22** (`scripts/platform/__tests__/hook-references.test.mjs`).

### Child migration steps

None — copier update is enough.

## v3.1.1

The `v3.1.0` cut failed its own `--push` twice and the harness could not say why: the command
discarded the stderr of its only network step, and the lease meanwhile asserted `marker-pushed`
with origin/main unmoved. Inert in a product — `release` refuses to run outside the template —
but the files ship, so the fixes get a version (the `v3.0.1` precedent).

### Changes

1. **A failed `release --push` prints git's stderr** (`scripts/platform/lib/commands/release.mjs`):
   the exec seam now captures stderr (and the spawn error when the process never ran), and the
   failure path prints it verbatim with the push's own exit status — or names its absence, which
   is a finding too. Until now `spawnSync` captured the text and the command threw it away, so
   the primary failure mode of the release's one network step could not be diagnosed by anyone.
2. **The lease stops asserting a push nobody confirmed** (`.../lib/release-lease.mjs`,
   `.../lib/commands/release.mjs`; the pre-push guard itself is template-only): the guard used to
   upgrade the stage to `marker-pushed` inside the pre-push hook, before git moved a byte — after
   a failed push the lease claimed a transfer that never happened. It now records
   `pushAttemptedAt`, the one fact it witnesses, and the upgrade moved to where the result is
   readable: `release --push` after git exits 0, and `--status` when origin/main's head is the
   lease's own marker (`reconcilePushedMarker`, no holder required — evidence reads the same for
   everyone). `--status` also prints the unconfirmed attempt while it lasts.

### Child migration steps

None — copier update is enough.

## v3.1.0

`v3.0.1` cut the six `catalog/*` entry tags and said of them: _"a child consumes entry versions
through `module.json`, not through these tags"_. That is what this release reverses. A tag nothing
reads has nobody to contradict it — `module add` now reads one, so an entry version a child
installs is a version the template actually published, not a string the lockfile takes on faith.

### Changes

1. **`module add` resolves an entry against its own tag** (`scripts/platform/lib/entry-tags.mjs`
   — new, `.../lib/commands/add.mjs`, `.../lib/commands/list.mjs`): for every entry in the install
   plan it resolves `catalog/<name>[-<variant>]@<version>` and records the result in
   `.platform-modules.lock` as `entryTag`, which `pnpm platform module list` prints. Three states,
   and they mean different things: the tag; `null` (asked, no such tag); the key absent (could not
   ask, or a lock written before this release). Until now the lock's only provenance was the entry
   version plus the _kernel's_ catalog ref — and that ref can be a branch, which moves. Lock entries
   written before this release are left alone; the field appears as modules are added or re-added.
2. **Missing tag fails the install when the catalog came from a released kernel tag**
   (new exit code `ENTRY_TAG_MISSING`, `--allow-untagged` to install anyway): the mirror image of
   the rule the template already applies to itself — every entry version a release ships has a
   tag. A moving ref (branch, no ref, local checkout) expects no tag yet, so it warns and installs
   with the absence recorded. The lookup goes to the template's **origin**, never to the local
   catalog clone: that clone is shallow and only carries tags pointing at the one commit it
   fetched, so it answers correctly only when the entry tag happens to anchor at the release being
   installed — unreliable is worse than empty.
3. **`--dry-run` now makes one read-only call** (`git ls-remote`) where it previously made none.
   Its guarantee — no files written, no `pnpm contract`, no drizzle, no vitest — is unchanged;
   without the lookup a dry run would stay silent about an `add` that fails on provenance. It also
   prints the entry tag it resolved.

### Child migration steps

None — copier update is enough.

## v3.0.1

`v3.0.0` was the release-coordination system's own first end-to-end run, and it left its lease
behind: with the tag already on origin, `--status` still reported `release em voo`. Inert in a
product — one never holds a release lease — but the files ship, so it gets a version.

### Changes

1. **The lease self-clears on tag evidence outside `acquireLease`**
   (`scripts/platform/lib/release-lease.mjs`, `.../lib/commands/release.mjs`): the tag check
   that retires a finished lease lived only in `acquireLease`, so a completed cut froze `main`
   for every non-holder until somebody cut the _next_ release. It is now one shared predicate
   behind `reconcileFinishedLease`, which `--status` runs — reported after the lease it found,
   and needing no holder, since the tag reads the same for everyone. Fails closed:
   `originTagExists` answering `null` leaves the lease standing, and a corrupt lease stays for
   `--abort --force`. Not an abort — nothing is abandoned, the marker is untouched.
2. **`--push`'s closing line stops promising a daemon**
   (`.../lib/commands/release.mjs`, `.claude/hooks/release-coordination.mjs`): it said the
   lease "limpa sozinho quando a tag existir", which nothing did. It now names the actor, and
   the PreToolUse block message says `--status` is what unfreezes the push it just refused.
3. **The six `catalog/*` entry tags exist for the first time** (AD-040, `docs/catalog/catalog.md`):
   AD-016 has called `catalog/<name>[-<variant>]@x.y.z` an entry's version truth since v1 while
   no such tag had ever been cut. All six are now tagged at `v3.0.0` (`322f327`), the release
   that shipped those entry versions — `attachment@3.0.0`, `audit@3.0.0`,
   `identity-single-tenant@3.0.0`, `notification@3.0.0`, `professional@1.0.0`, `tag@3.0.0`.
   The variant segment is mandatory where `module.json` declares one, so two implementations of
   a module can never claim one ref. **Template-side only** — no shipped path changes, and a
   child consumes entry versions through `module.json`, not through these tags.

### Child migration steps

None — copier update is enough.

## v3.0.0

The kernel's first breaking release since `v2.0.0`: cookie names go neutral, storage env drops
its R2 shape, the audit clock's timezone becomes configuration, and `identity` narrows to
authentication — the professional profile and schedule slice it used to carry becomes its own
catalog entry.

### Changes

1. **Cookie names go neutral, CSRF gets a same-host seam**
   (`catalog/identity/single-tenant/api/identity.config.ts`,
   `.../api/api/guards/cookie.ts`): `COOKIE_NAME` defaults to `__Host-app_session`,
   `DEVICE_COOKIE_NAME` to `__Host-app_device`; the CSRF cookie name, previously a literal in
   the guard, becomes `CSRF_COOKIE_NAME` (default `app_csrf`), read by the SPA's
   `configureClient({ csrfCookieName })` too. `COOKIE_SAMESITE=none` now requires `API_ORIGIN`
   on the same host as `WEB_ORIGIN` at boot — the CSRF cookie is host-only, so a cross-host SPA
   could never read it; that used to fail silently on every mutating request.
2. **Storage env sheds its R2 shape**
   (`apps/api/src/shared/infra/storage/storage.config.ts`, `s3-storage.adapter.ts`):
   `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT` rename to
   `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, `STORAGE_BUCKET`, `STORAGE_ENDPOINT`;
   the generic S3 adapter now requires an explicit `STORAGE_REGION` — R2 implied `auto` and
   never exposed it to the caller. `R2_ACCOUNT_ID` has no successor: the adapter models
   endpoint/bucket/credentials/region, not account.
3. **The audit clock's timezone becomes configuration**
   (`apps/api/src/shared/config/env.ts`, `shared/kernel/clock/bucket-sql.ts`): `APP_TIMEZONE`
   replaces the constant that used to fix day/week bucketing at the owner's timezone, validated
   against the IANA set the runtime knows, defaulting to `UTC`. A child that does not declare
   it moves its aggregation boundary; no data is lost — `audit.entries` keeps the instant, only
   how it is read changes.
4. **`identity` narrows to authentication**
   (`catalog/identity/single-tenant/api/domain/access/access-profile.types.ts`,
   `.../api/domain/entities/user.entity.ts`, `module.json` — `8ba8360`, `97467fe`): the
   `professional` literal leaves `BASE_ACCESS_PROFILES` (the Postgres enum
   `identity.access_profile` derives from it, and Postgres has no `DROP VALUE` — dropping it is
   a type recreation, run in its own transaction, separate from any that writes a new literal,
   AD-004); `serves_clients`/`birth_date` leave `identity.users`, and the five satellite tables
   (`user_professional_areas`, `user_professional_services`, `user_scheduling_areas`,
   `user_professional_schedule_configs`, `professional_default_hours`) leave `schemaExports`.
   `identity.attach_audit()` keeps redacting the 7 core tables; the 7 professional tables move
   to `professional.attach_audit()`.
5. **`professional` is born as its own catalog entry, at `1.0.0`**
   (`catalog/professional/module.json`): the profile/schedule slice `identity` used to carry,
   now `professional_profile` (PK `user_id`, FK to `identity.users.id` `ON DELETE CASCADE`)
   plus the five satellites; `dependsOn: identity >=3.0.0 <4.0.0`, never the reverse, so no
   `identity ↔ professional` cycle forms.
6. **Docs are delivered by where they live** (`copier.yml`, `docs/platform/`,
   `scripts/platform/__tests__/`): the four template-only docs moved into `docs/platform/`,
   anchored in `_exclude` as `/docs/platform`; the per-file entry that used to exclude
   `docs/catalog/README-contract.md` went with them, so no `docs/` entry names an individual
   file any more. The child keeps every other doc, including the branch, commit, worktree and
   spec rules that used to sit next to the template's own release mechanics in
   `docs/agents/workflow.md`. A guard recomputes the shipped set from `copier.yml` on every
   run and fails, with `file:line` and the token, when a shipped doc names a path or an
   excluded workflow the child never receives. A mention that is correct precisely because
   the thing is absent is annotated in the doc itself, at the end of the line, with
   `<!-- audience-contract: <token> — <reason> -->`.
7. **Releases serialize through a lease; the CLI learns `--status`/`--abort`**
   (`scripts/platform/lib/release-lease.mjs`, `scripts/platform/lib/commands/release.mjs`,
   `scripts/platform/lib/exit-codes.mjs`, `scripts/platform/catalog-lint.mjs`):
   `pnpm platform release` acquires a per-checkout lease, refuses when origin already
   carries an untagged marker, and exits `RELEASE_LOCKED` (13) when another session holds
   the cut; the changelog lint fails when two sections sit above the latest tag. The new
   module ships with the CLI but is inert in a product — `release` still refuses to run
   there, and no lease is ever created outside the template.

### Child migration steps

1. `pnpm platform module add professional` — install the new entry before touching `identity`:
   its `module.json` `schemaExports` is the canonical list of the six tables the satellite data
   moves into, and step 5 below targets those names.
2. `pnpm platform template migrate` — offers the cookie escape hatch in `apps/api/.env`:
   commented `COOKIE_NAME=` / `CSRF_COOKIE_NAME=` lines pointing at
   `docs/advisories/ADV-20260824-03.md`. Leave them commented to accept the new
   `__Host-app_session` / `app_csrf` defaults and log out every live session; uncomment and set
   the `2.x` values (and `DEVICE_COOKIE_NAME` by hand — the script does not offer it) to keep
   everyone logged in. Under `COOKIE_SAMESITE=none`, also set `API_ORIGIN` to the same host as
   `WEB_ORIGIN`.
3. `pnpm platform template migrate` — renames `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
   `R2_BUCKET`, `R2_ENDPOINT` to their `STORAGE_*` names in `apps/api/.env`, adding
   `STORAGE_REGION=auto` (R2's implicit region) whenever any of the four were renamed.
4. `pnpm platform template migrate` — writes `APP_TIMEZONE` into `apps/api/.env` when the key
   is not already declared, preserving the day/week boundary the kernel used to fix before
   `3.0.0` (the literal it restores is `PREVIOUS_TIMEZONE` in
   `scripts/platform/migrations/v3.0.0.mjs`); declare a different value first to adopt another
   timezone instead.
5. `pnpm --filter api db:migrate` — apply a product migration, hand-written from the three SQL
   blocks in `docs/advisories/ADV-20260824-01.md`: copy `serves_clients`/`birth_date` and the
   five satellites into the tables `professional` (step 1) declares, then — in a transaction of
   its own, separate from step 1's install (AD-004) — recreate `identity.access_profile`
   without the `professional` literal, reassigning any row that still used it.

## v2.4.1

`v2.4.0` was tagged by a release workflow that never rendered a Next child, so it shipped a
Next shell whose comment named Vite variables. Both are fixed.

### Changes

1. **The Next shell stops naming `VITE_` variables**
   (`apps/web-next/src/_app/layout/root-layout.tsx`): the code always read `NEXT_PUBLIC_*`,
   but the comment above `resolveAppName` cited `VITE_APP_NAME` / `VITE_LOCALE`, and the
   brand-hygiene assertion over a rendered child rejects `VITE_` in a Next shell — comments
   included.
2. **The release gate certifies everything the branch gate certifies**
   (`.github/workflows/release.yml`): it ran neither `template:smoke` nor any `web_stack`
   leg of `catalog:check`, so `v2.4.0`'s release was green while `ci.yml` on the same tree
   was red. `catalog:check` gains the `web_stack` dimension, a two-leg `smoke` job joins
   `tag.needs`, a `coverage` job runs the same `test:coverage` gate, and `verify` picks up
   `contract:check` (with `ci.yml`'s env block), `--filter api build:emit` and
   `turbo build --filter=web` — running `turbo lint typecheck` literally rather than through
   the `pnpm check` alias. `release-gate-parity.test.mjs` derives the requirement from
   `ci.yml` itself: every `pnpm`/`pipx` command CI runs on `push: main` must be run by a
   release job inside `tag`'s transitive `needs` closure, and every matrix dimension `ci.yml`
   declares must exist on the same-named release job. Reachability is part of the
   invariant — a job that runs the command without gating the tag certifies nothing.
3. **`copier` is pinned to `9.17.2`** (`ci.yml`, `release.yml`): the version
   `copier-questions.test.mjs` derives its guarantee from. Five install sites.

### Child migration steps

None — copier update is enough.

## v2.4.0

A release can no longer be cut by accident: the `release` subcommand rejects the flags
it does not know instead of ignoring them. A Next product also stops reading as a Vite
one in its own README and AGENTS.

### Changes

1. **`platform release` refuses unknown flags** (`lib/commands/release.mjs` + `cli.mjs`):
   the argument parser accepts any `--x` silently, so a flag the subcommand did not know
   — `--help` among them — was dropped, the version fell back to the changelog's latest
   section, and the empty marker commit was created anyway. An allow-list now runs before
   the command touches git: `--help` prints the usage and exits `0`, any other unknown
   flag exits `2` (`USAGE_ERROR`). Only `release` is guarded — it is the one subcommand
   where an unknown flag has a destructive default.
2. **A Next child no longer calls itself a Vite one** (`AGENTS.md.jinja` + `README.md.jinja`):
   the header, the `apps/web` tree row and the "does not typecheck" tripwire stated the
   stack unconditionally, so `web_stack=next` rendered "React/Vite" and told the agent to
   watch `Vite dev`. All three now branch on `web_stack` (`React/Next.js`, `route access`,
   `` `next dev` ``). The Vite render is byte-identical — each `else` reproduces the
   previous text.
3. **Platform tooling stops exiting `0` having done nothing** (`scripts/platform/lib/entries.mjs`,
   `lib/template-version.mjs`, `scripts/template-smoke.mjs`): the broken-path guard is fixed at
   every site that resolves an entry path (8 of them); `readTemplateVersion` parses through the
   shared version parser; `template:smoke` now executes the platform CLI inside a **rendered
   child**, not the template tree, so it fails loudly instead of passing on the wrong tree.
4. **First-run truth** (`apps/api/src/shared/config/env.ts`, `docker-compose.yml`,
   `README.md.jinja`, `docs/dev/local-environment.md`): one canonical API port (`3000`); the
   shipped `REDIS_URL` authenticates against the shipped Redis; every documented first-run
   command exists (`db:seed` removed, not left dangling); supported dev platforms declared;
   the legacy `SyncLegacyModule` backfill story (`RUN_BACKFILL`) is gone.
5. **Product-facing docs stop naming owner infrastructure** (`docs/agents/infra.md.jinja`,
   `docs/dev/deploy.md.jinja`, `docs/agents/workflow.md`, `AGENTS.md.jinja`): rewritten to
   platform-level facts; the GitHub issue area-label list becomes a `gh label list` discovery
   placeholder instead of a hardcoded vocabulary.
6. **Module lifecycle commands tell the truth about what they did**
   (`scripts/platform/lib/apply.mjs`, `lib/commands/advisory.mjs`, `lib/exit-codes.mjs`,
   `.claude/hooks/pending-advisories.mjs`): `.platform-modules.lock` paths are child-relative;
   `--rollback` preserves the registry, exits non-zero, and unwinds a failed `--with-deps` or
   refuses outright; `advisory detect` has one exit-code convention (no longer coalesced with
   "not affected"); `pending-advisories` is silent when there is nothing to adopt.
7. **Web app config seam** (`apps/web/src/app/router/shell.tsx`, `shared/config/routes.ts`,
   `apps/web/index.html`): app name, locale and favicon come from configuration, not a
   hardcoded brand; installing identity edits no platform file; protected routes join without
   editing `routes.ts`; route slugs are configuration, not Portuguese literals.
8. **API kernel locale and boot/tenant seams** (`apps/api/src/shared/kernel/i18n/`,
   `src/main.ts`, `src/bootstrap.product.ts`, `shared/kernel/context/request-context.ts`):
   messages come from a `DEFAULT_LOCALE`-selected pack; a product gets its own bootstrap seam
   plus `rawBody`; tenant context gets a one-shot `setTenant` writer; the pool's 503 spec no
   longer depends on host latency.
9. **Catalog release gate closes its own gaps** (`scripts/platform/lib/lint.mjs`,
   `catalog-lint.mjs`, `release-preflight.mjs`, `.github/workflows/ci.yml`): the entry-bump
   rule moves into `catalog:lint` itself; `lintAdvisoryPathScope` rejects a `detect` path
   prefixed with `catalog/`; CI gives the bump gate a real baseline; `contract:check` becomes
   a CI step that survives `module add` (the old drift detector was a spec `module add` deletes).
10. **One canonical home for the language rule, one message table per catalog entry**
    (`docs/code-quality.md`, `catalog/*/api/**/errors.ts`,
    `catalog/notification/api/application/catalog/notification-catalog.ts`): `product_locale`
    threads the language convention through every doc restating it; each catalog entry owns
    its own message table instead of sharing one; the identity entry's prose is retired of
    the pilot's business vocabulary.
11. **`copier.yml` gets a single owner** (`copier.yml`): the requirements editing it
    independently now go through one task, closing the gap that made each acceptance
    criterion unprovable in isolation.
12. **The five catalog entries' advisories and versions are corrected**
    (`catalog/*/module.json`, `catalog/*/CHANGELOG.md`,
    `docs/advisories/ADV-20260822-0{1,2,3,5}.md`): each `affects` range tightens to
    `>=1.0.0 <2.0.1`; each `CHANGELOG.md` gains the real reason; all five bump `2.0.1` →
    `2.0.2`.
13. **The harness's P0 taxonomy is domain-neutral** (`.agents/skills/tlc-spec-driven/**`,
    `docs/agents/harness.md`): `opus` is reserved for "auth, payment(s), data integrity, or a
    rule the product's own domain doc marks critical" — a deferred list, not a hardcoded
    enumeration.
14. **A brand-hygiene gate scans the rendered child**
    (`scripts/platform/__tests__/brand-hygiene.test.mjs`,
    `apps/api/src/modules/module-boundaries.spec.ts`): `docs/`, `.claude/` and
    `.github/workflows/` in a freshly rendered child are scanned for the owner's brand tokens
    and infra nouns; hooks/handbooks now name only files that ship; the module-boundary
    guard's scan widens to catch a stray owner term the earlier scope missed.

### Child migration steps

None — copier update is enough.

## v2.3.0

The update contract: a tag only ships green, the kernel carries advisories like any
catalog entry, and the product reads them before updating instead of after. A new copier
question also picks the product's headless front shell — additive, with no migration.

### Changes

1. **Release gate, cut from a marker commit** (`release.yml` + `release-preflight.mjs` +
   `lib/release-marker.mjs`, template-only): the full gate — version/tag/ref checks,
   unbumped-entry check, manual-step check on a non-major changelog — still guards the
   tag, but `workflow_dispatch` is gone. `release.yml` now triggers on `push` to `main`
   and does nothing unless the head commit is an **empty** `chore(release): vX.Y.Z`;
   `pnpm platform release [version]` runs preflight locally and writes that marker,
   never tagging and never pushing. `.github/workflows/catalog.yml` is merged into
   `ci.yml`, which skips itself on a marker push to `main` (AD-036).
2. **Kernel advisories** (`module: kernel` in `lib/advisories.mjs`): matched to the
   installed template version regardless of the module lock; `ADV-20260823-01`/`-02`
   cover issue #9 and the fixture leak.
3. **Remote feed** (`lib/advisory-feed.mjs`): `status`/hook read `docs/advisories/` from
   the latest tag (24 h cache) merged with local by id.
4. **Cadence** (`docs/dev/template-update.md`): `overdue` marks past each kind's
   recommended days; nothing blocks.
5. **Executable migrations** (`pnpm platform template migrate`): runs every
   `migrations/v<X.Y.Z>.mjs` up to target, idempotent per script.
6. **No dev server left hanging** (`.claude/hooks/no-servers-left-behind.mjs` +
   `lib/dev-servers.mjs`): `SubagentStart`/`SubagentStop` terminate what an agent booted
   and never killed; `kill-orphan-dev-servers.mjs` (`SessionEnd`) becomes the backstop and
   now sees the API (`nest start --watch`) and the watchers, not only Vite.
7. **Format gate** (`.prettierrc` + `lefthook-local.yml` + `format.yml`, template-only):
   `pnpm format:check` runs again (the Tailwind plugin it named is gone); a `pre-commit`
   job formats and re-stages staged files instead of failing the commit; CI checks
   `main`/PRs. The five entries the reformat rewrote (`attachment`, `audit`,
   `notification`, `tag`, `identity/single-tenant`) went `2.0.0` -> `2.0.1`, mechanical
   formatting only, no behaviour change. A child gains a `.prettierrc` that loads — not
   the gate; opt in by copying the `format` job into a local lefthook file and
   `format.yml` into `.github/workflows/`.
8. **New copier question `web_stack`** (`vite` | `next`, default `vite`): picks the
   product's headless front — see [`template.md`](template.md#module-catalog). Additive:
   `copier update --defaults` (or `--skip-answered`) writes `web_stack: vite` into the
   answers file of an existing child, preserving its current Vite front with no action
   required. New decision in `.specs/STATE.md`: AD-037.

### Child migration steps

None — copier update is enough.

## v2.2.1

Two `module add` fixes (issues #10, #11). No contract change; migration = re-run
what failed.

### Changes

1. **Second `module add` on the same machine died on the catalog cache** (issue #10,
   `scripts/platform/lib/catalog-source.mjs`): `resolveCatalog` cloned into the cache
   dir without ever reading it — the second call hit `destination path already exists`,
   mislabeled "catálogo inacessível". Now: intact clone of an immutable ref (tag) is
   reused; mutable ref (branch) or corrupted/half clone is discarded and re-cloned.
   A real access failure still reports as unreachable.
2. **Custom migration SQL written outside the journal** (issue #11,
   `scripts/platform/lib/migrations.mjs`): destination names were computed from a
   predicted index, so an entry with no schema diff (no baseline) shifted every custom
   SQL one file above the one drizzle registered — the journaled file kept the empty
   stub (for `identity`, the `auth_events` append-only control). Names are now read
   from the journal after each `generate`; the shipped SQL overwrites the registered
   file and the lock only lists files that exist.

### Child migration steps (`copier update` from v2.2.0)

1. Clean `git status`, then `copier update` (or `--vcs-ref v2.2.1`) — only
   `scripts/platform/**` and this changelog change.
2. If a previous add left stub-in-journal / orphan-outside, `--rollback` (or remove
   the orphans) and re-run the add. No manual cache cleanup is needed anymore.

## v2.2.0

The product gains the routine that brings the template forward, and the answers file it
was born with is repaired. No contract change and no migration; one manual step.

### Changes

1. **`pnpm platform status`** (`scripts/platform/lib/commands/status.mjs`): installed
   template version (`_commit`) vs the latest stable `v*` tag on `_src_path` via
   `git ls-remote` (8s timeout, `--offline`), the entries in the lock, the pending
   advisories; `--json` for agents. Shared lib `scripts/platform/lib/template-version.mjs`.
2. **Harness: `template-behind` hook** (`.claude/hooks/template-behind.mjs`, on
   `SessionStart` and the first `UserPromptSubmit`): same check, one `ls-remote` per 24h
   per machine cached in the OS temp dir, silent offline and silent in the template
   repository. Names the skill when the product is behind.
3. **Skill `template-update`** (`.agents/skills/template-update/`): one tag per cycle in
   a worktree, conflict rules by ownership, the changelog's child migration steps, then
   stale entries (`port-module-update`) and advisories, gates and commits; push stays the
   user's act. `module update` now also points at it.

4. **Fix: the product's `.copier-answers.yml` was a test fixture.** copier writes any
   tracked file named like `_answers_file` to the product root, before `_exclude`:
   `scripts/platform/__tests__/fixtures/child/.copier-answers.yml` overwrote the rendered
   answers with `_commit: v1.0.0` and no answers. Every product born from v1.0.0 to
   v2.1.0 cannot `copier update` ("Question project_name is required") and
   `module add` cloned the catalog at v1.0.0. The fixture is renamed;
   `copier-answers-leak.test.mjs` guards it.
5. **Guard for issue #9 (`kernelRange` not opened on the bump).** `v2.0.0` shipped the
   five entries at `2.0.0` with `kernelRange ">=1.0.0 <2.0.0"`, so no `v2.0.0` child
   could `module add` anything (exit 8); `v2.1.0` already carries `">=2.0.0 <3.0.0"`.
   `pnpm catalog:lint` now fails when an entry's `kernelRange` excludes the latest
   version of this changelog (the version `catalog:check` simulates and the next tag
   carries); the pre-commit glob includes this file. Template-only, nothing for the child.

### Child migration steps

1. **Repair `.copier-answers.yml` by hand, once, before `copier update`**: add the
   answers (`project_name`, `project_slug`, `github_org`, `github_repo`, `root_domain`,
   `app_domain` — from `AGENTS.md`, `package.json`, `README.md`) and set `_commit` to
   the tag the product was really generated from (the top entry of the product's copy
   of this changelog). Commit, then `copier update`.
2. `copier update` brings the command, the hook (in `.claude/settings.json`) and the
   skill; copier's post-task `pnpm skills:sync` links it — nothing else manual.

## v2.1.0

Security audit remediation (2026-08-22 white-box audit, 4 High / 9 Medium). Breaking for
every child despite the minor: several kernel defaults changed from "silently degrade" to
"fail closed at boot" — `v2.0.0` was tagged before this landed, so it ships on its own tag.

### Changes

1. **Fail-closed kernel configuration; hardened identity, attachment, notification, audit, tag.**
   The five catalog entries stay at `2.0.0` (`kernelRange` `">=2.0.0 <3.0.0"` covers this
   tag) and each ships a second advisory (`ADV-20260822-01..05`). An entry's audit trail is
   now attached by a hook the entry declares (`<schema>.attach_audit()`, run by
   `audit.attach_module_hooks()` at the end of audit's install — AD-032).

   | Change                                              | Child action                                                                                                                                                               |
   | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `NODE_ENV` and `DATABASE_SSL` lose their default    | Set both explicitly in every environment — the boot now fails fast instead of guessing                                                                                     |
   | `BREACH_CHECK_ENABLED` (identity) loses its default | Set it explicitly — a missing value no longer silently means "don't check for breached passwords"                                                                          |
   | `TRUST_PROXY_HOPS` default changes to `0`           | Set the real hop count explicitly (e.g. `2` for a Cloudflare → Traefik chain) — `0` alone means "trust nothing in front", every request looks like it comes from the edge  |
   | `redis://` in production                            | Refused unless `REDIS_ALLOW_PLAINTEXT=true` — use `rediss://` or set the flag deliberately                                                                                 |
   | `/docs` in production                               | Off unless `DOCS_ENABLED=true` — was reachable by default before                                                                                                           |
   | `nest-cli.json` swc `ignore`                        | `copier update` brings the new ignore globs for `testing/`, `__e2e__/`, `parity/`, `__parity__/` — no manual action                                                        |
   | Boot seed                                           | The entrypoint now discovers `dist/modules/*/seeds/bootstrap.js` by glob (one per installed module) instead of a single template script — no product action, informational |
   | `@RateLimit` import path                            | Moves to `shared/kernel/rate-limit/rate-limit.decorator` — the codemod/`copier update` updates in-kernel usages; a product importing it directly updates the path by hand  |
   | Redaction list (`sensitive-keys.ts`)                | Widens to include `cookie` and `link` — a product with its own redaction allowlist built on the same fragments picks up the wider default on `copier update`               |
   | `outbox-dead.purge` maintenance job                 | Registers with `lockId` **6** (`maintenance-registry.ts`) — a product with a custom job must not reuse this id                                                             |

   **DX note**: `pnpm contract` (`apps/api` `ts-node src/openapi/export-openapi.ts`, boots the
   Nest app to introspect routes) now needs the kernel's env loaded — `NODE_ENV`/`DATABASE_SSL`
   and the rest of `env.ts` no longer have defaults, so running it with an incomplete `.env`
   fails at boot instead of generating a partial contract.

### Child migration steps

1. `copier update` brings the swc `ignore` globs and the entrypoint's seed glob — no manual action.
2. Set `NODE_ENV`, `DATABASE_SSL`, `TRUST_PROXY_HOPS` and, if the `identity` entry is
   installed, `BREACH_CHECK_ENABLED` explicitly in every environment — the boot now fails
   fast when any of these is absent. Set `REDIS_ALLOW_PLAINTEXT`/`DOCS_ENABLED` if production
   needs `redis://` or `/docs` on.
3. Apply the `ADV-20260822-*` advisories of the entries already installed
   (`pnpm platform module …`, see `docs/catalog/catalog.md`).

## v2.0.0

The Jest → Vitest port (item 1) and the lean-docs harness hook (item 2). Breaking for every
child: the specs change runner and the five catalog entries move to `2.0.0`.

### Changes

1. **Vitest replaces jest as the api runner and runs the whole root.** One runner,
   configs and scripts at the root (`vitest.config.mts`, `vitest.coverage.mts`,
   `vitest.integration.mts`); `test:coverage` becomes the pre-push gate (it needs
   Docker); the lint rules were updated to the new runner. The five catalog entries
   (attachment, audit, identity/single-tenant, notification, tag) move to `2.0.0`, each
   with a `breaking` advisory (`ADV-20260821-01..05`). Two new decisions in
   `.specs/STATE.md`: AD-027 (pre-push gate = `test:coverage`, coverage floors of 90
   on every metric, global and per glob, never lowered to pass) and AD-028 (Vitest `projects` is the
   monorepo's only runner, nothing outside it).
   The floors are a flat **90** on statements, branches, functions and lines — a global
   threshold plus one per glob (`apps/api/src/**`, `apps/web/src/**`). The template's own
   api does not clear it yet (measured 87.70 / 74.21 / 91.30 / 88.44 at the merge), so the
   coverage step is red until that gap is covered; the web clears it (94.78 / 94.51 /
   95.56 / 96.58). A floor is never lowered to make a push pass.
2. **Harness: `docs-stay-lean` hook** (`.claude/hooks/docs-stay-lean.mjs`, wired in
   `.claude/settings.json` on `Edit|Write|MultiEdit` and `Bash`). A handbook edit that
   grows the file by more than 30 lines, a new handbook over 80 / ADR over 60, rationale
   prose outside `docs/adr` or a shell write into `docs/` is refused;
   `PLATFORM_DOCS_LEAN_OFF=1` disables it. Rule in `docs/code-quality.md § Documentation`,
   tripwire in `AGENTS.md`. `docs/agents/workflow.md` now states that push, release,
   `v*` tag and deploy-branch moves are the user's acts. Not breaking.

### Child migration steps

1. `copier update` already brings the root runner configs (`vitest*.mts`),
   `lefthook.yml`, `ci.yml`, the eslint configs, the swc `ignore` globs and the entrypoint's
   seed glob — no manual action for any of those.
2. `node scripts/platform/jest-to-vitest.mjs apps/api/src apps/api/test apps/web/src`
   rewrites the product's specs for the new runner.
3. `pnpm lint:fix` settles what the codemod left out of order (import order and such).
4. Remove `jest`, `@swc/jest`, `@types/jest` and `nyc` from `apps/api`; remove
   `@vitest/coverage-v8` from `apps/web` (web coverage moved to the root).
5. `pnpm install`.
6. Apply the `ADV-20260821-*` advisories of the entries already installed
   (`pnpm platform module …`, see `docs/catalog/catalog.md`).
7. Run `pnpm test:coverage` once and read the gap: the coverage floors are 90 on all four
   metrics, and a product whose tree does not clear them will have `pre-push` blocked until
   it does. Cover the gap — do not lower the floor.

## v1.2.0

Refactor of the platform tooling: the child layout, the install order and the child
harness each get a single owner, the advisory gate now applies per commit in CI, and
the product stops receiving the tooling that only exists with `catalog/` present. No
contract change and no migration.

### Changes

1. **Child layout in one module (`scripts/platform/lib/child-layout.mjs`).** Where an
   entry lands inside the child (`apps/api/src/modules/<name>`, `__parity__`,
   `<webRoot>/entities/<name>`, `.env`, `platform-modules.ts`, `platform-schema.ts`,
   `drizzle/migrations`) was recomputed in `plan.mjs`, `add.mjs`, `adopt.mjs` and
   `migrations.mjs`. Now they all consult `childLayout(cwd)` / `webRootFor(name)`.
2. **`catalog:typecheck` is no longer a shell one-liner.** Staging became
   `scripts/platform/catalog-stage.mjs`: it discovers the entries via `catalog/`
   (hand-written list eliminated), has teardown, accepts `--keep` and exits 0 in a
   checkout without `catalog/` — before, the child's pre-push broke at that step.
3. **One install-order resolution.** `plan.resolveDeps` delegates to
   `catalog-graph.resolveInstallOrder`. This **fixes** `module add <entry> --with-deps`
   when the dependency lives under a variant (`identity` in `identity/single-tenant/`),
   which failed with ENOENT on `catalog/identity/module.json`.
4. **Child harness (`scripts/platform/lib/child.mjs`, formerly `render-child.mjs`).**
   It absorbs the env defaults, the scratch dir, the teardown with `--keep`, the SIGINT
   handling and the `pnpm check && pnpm test` sequence, which were duplicated between
   `catalog:check` and `template:smoke`. `template:smoke` now cleans the scratch dir on
   SIGINT.
5. **Advisory gate per commit in CI.** `advisory-required.mjs` gains `--range
   <base>..<head>`; `.github/workflows/catalog.yml` calls the module instead of
   reimplementing the rule in shell. The previous `git reset --soft base` judged the
   PR's entire diff against the head's message, so an `Advisory: none` trailer on the
   last commit exempted all the others (`.specs/LESSONS.md` L-009).
6. **The catalog tooling stops leaking into the child.** `catalog/` was already out of
   the copy, but the scripts that only exist because of it were not: `catalog-check.mjs`,
   `catalog-lint.mjs`, `catalog-stage.mjs`, `advisory-required.mjs`, `template-smoke.mjs`,
   `lib/child.mjs`, `lib/lint.mjs`, `scripts/platform/__tests__/**` and
   `docs/catalog/README-contract.md` went into `_exclude`. What **broke**: the product's
   `lefthook.yml` called `catalog:typecheck` on `pre-push`, `catalog:lint` on
   `pre-commit` (with a glob on `docs/advisories/**`, which the child has) and
   `advisory-required` on `commit-msg` — template gates running on every product commit
   and push. These three moved to `lefthook-local.yml` (merged by lefthook, outside the
   copy) and call the module directly instead of the `package.json` script. The child's
   manifest is pruned by a new `_task`, before `pnpm install`: the `catalog:*`,
   `template:smoke` and `test:scripts` scripts go out, and `name` becomes the
   `project_slug` — before, every product was born with `"name": "platform-template"` at
   the root. This cannot be solved with a `package.json.jinja`: copier's `_exclude`
   matches by **destination** path, and both files land in the same `package.json`.
   `child-manifest.test.mjs` blocks any new `catalog/`-dependent script left out of the
   prune list.
7. **`_exclude: catalog/` took `docs/catalog/` along with it.** A gitignore pattern
   without a leading `/` is not anchored: it matched any directory named `catalog` at
   any depth. The child never received `docs/catalog/catalog.md` — which its own
   `AGENTS.md` lists as the "install/update a catalog entry" handbook. It became
   `/catalog`, without a trailing slash: copier tests the destination as a `Path`, which
   never carries the slash, so `/catalog/` let the root directory slip through and be
   born empty in the child. `docs/catalog/README-contract.md` stays out, now via an
   explicit entry.
8. **Public repository, with a public face.** The template becomes public on GitHub —
   `copier copy` and the catalog clone on `module add` were already HTTPS, so the
   product no longer needs an SSH key. In come `.github/README.md` (the repository page,
   since the root only has `README.md.jinja`, which renders the product's README),
   `.github/assets/banner.svg` and `LICENSE` (MIT). All three are in `_exclude`: the
   product writes its own README and decides its own license.
9. **Docs and handbooks in English; architecture handbooks consolidated.** Everything
   under `docs/`, plus `AGENTS.md`, `README.md` and the template-only handbooks, is now
   English. `docs/back/back-arch.md` and `docs/front/front-arch.md` became
   `docs/arch/back.md` and `docs/arch/front.md` — purely conceptual, at most 200 lines
   each, no code samples: mechanics live in the code and in the conformance specs, and
   the inherited ADR numbers are gone from them. The Golden Rules keep their numbering
   (back 1–32, front 1–26), so every citation by number still holds.
   `docs/dev/ambiente-local.md` became `docs/dev/local-environment.md`; the ADR
   file-name template is `NNNN-title.md`. Hooks, agent definitions, skills and code
   comments that cited the old paths were re-pointed; `.rgignore` (two dead
   `docs/superpowers/` entries) is gone. The heading literals in
   `docs/catalog/README-contract.md` stay in Portuguese on purpose — `catalog-lint`
   and the entry READMEs depend on them.

### Child migration steps

1. `copier update` — no manual action. Whoever called `render-child.mjs` directly (there
   is no known caller outside the template) now imports `lib/child.mjs`.
2. `copier update` deletes from the product the files that went into `_exclude`, rewrites
   `lefthook.yml` and prunes `package.json`. If you had edited either of the two by hand,
   copier asks before overwriting. The root package `name` changes from
   `platform-template` to the `project_slug` — the `_task` itself runs `pnpm install`
   after that.
3. `copier update` deletes `docs/back/`, `docs/front/` and `docs/dev/ambiente-local.md`
   and adds `docs/arch/` and `docs/dev/local-environment.md`. If the product edited any
   of the removed handbooks, move those edits into the new files (or into a product ADR)
   before updating — copier flags the conflict. Product ADRs, specs and comments that
   cite the old paths need re-pointing (`git grep -l "back-arch\|front-arch\|ambiente-local"`
   lists them); citations of a Golden Rule by number keep working.

## v1.1.1

Documentation only: the v1.1.0 entry of this changelog cited a product's package scope
as an example of private registry; the example is gone. No contract change,
no migration.

### Child migration steps (`copier update` from v1.1.0)

1. Clean `git status`, then `copier update` (or `copier update --vcs-ref v1.1.1`) —
   only `docs/dev/template-changelog.md` changes.

## v1.1.0

Agent harness ported from the pilot and cleanup of the private-registry leftovers
that remained in the kernel. No contract breaking change: `pnpm contract` is not
needed and there is no new migration.

### Changes

1. **Pilot harness.** New hooks `dispatch-log.mjs` (records every `Agent` call and
   every `SubagentStart`/`SubagentStop` in a `dispatch-log.jsonl` next to the
   transcripts, read by `pnpm dispatch:report`) and `wave-plan-check.mjs` (re-validates
   the wave/cluster rules on every write of `tasks.md`); `delegate-to-subagent.mjs`
   gains a direct-navigation quota per turn. Agents (`spec-worker`, `spec-verifier`,
   `repo-scout`, `shell-runner`) and the `tlc-spec-driven` skill (orchestrator card,
   vertical clusters) updated; delegation baseline documented in
   [`docs/agents/harness.md`](../agents/harness.md).
2. **CI workflows.** `.github/workflows/ci.yml` (lint/typecheck/builds, unit and
   coverage gate with testcontainers) and `feedback-triage.yml` (report triage via
   `repository_dispatch`) now come from the template.
3. **`.npmrc` removed and `Dockerfile.dev` simplified.** Mapping a package scope to a
   private registry was a product leftover; `apps/api/Dockerfile.dev` no longer
   requires a build token and the corresponding sections were removed from
   [`local-environment.md`](local-environment.md) and [`deploy.md`](deploy.md).
4. **`module add` understands copier's shorthand `_src_path`.** Copier writes
   `_src_path: gh:<org>/<repo>` in the product's `.copier-answers.yml` (even when
   generated from a local checkout, it normalizes to the origin remote); the catalog
   resolver now expands `gh:`/`gl:` to the https URL before `git clone`.
   Before, the first `pnpm platform module add` of a product generated from `gh:...`
   failed with "catálogo inacessível".

### Child migration steps (`copier update` from v1.0.0)

1. Clean `git status`, then `copier update` (or `copier update --vcs-ref v1.1.0`).
2. **If the product uses its own private registry**: keep your `.npmrc` in the merge
   (reject the deletion) and restore the secret/build-arg in your `Dockerfile.dev` —
   the template no longer ships them.
3. If the product already has its own `ci.yml`/`feedback-triage.yml` in
   `.github/workflows/`, resolve the merge by keeping your version or adopting the
   template's (`feedback-triage.yml` assumes the feedback module installed and the
   corresponding secrets in the repository).
4. `pnpm install`.

## v1.0.0

The template now distributes only the kernel; the modules that used to come via copier
become versioned catalog entries (`catalog/<entry>[/<variant>]/`, outside the rendered
template), installed with `pnpm platform module add` — see
[`template.md`](template.md#module-catalog).

### Breaking changes

1. **Kernel-only; modules become catalog entries (AD-013).** Slot files
   (access profiles, permission catalogs, upload profiles) were removed —
   AD-001 retired. Extension is now `dependsOn` between entries or a kernel port,
   never again a slot edited by the product.
2. **The kernel access seam changes shape.** `ACCESS_REQUIREMENT` (metadata
   `{ kind: "public" | "authenticated" | "permission", key? }`) is the only source read
   by the kernel access guard; the old access metadata keys go out of circulation.
   `SelfService()`/`OptionalAuth()` now write `ACCESS_REQUIREMENT` directly.
   `IS_MACHINE_TO_MACHINE_KEY` survives — it is a CSRF opt-out, not an access requirement.
   Any product-owned guard or decorator that read the old keys breaks. On the web, the
   `RouteAccess` type (`apps/web/src/shared/config/route-access.types.ts`) changes shape:
   `{ kind: "public" } | { kind: "authenticated" } | { kind: "permission"; key: string }` —
   the `self` variant becomes `authenticated` and `permission` gains `key: string`. A
   product that consumes `RouteAccess` directly needs to update the literals.
3. **The kernel log loses the `sessionId` field.** The session surface left the kernel;
   the logger no longer has a kernel-safe source to rebuild that field. A product that
   relied on a correlated `sessionId` in the structured log needs to rebuild it in its
   own entry.
4. **`/docs` remounted without authentication.** `GET /docs` no longer requires login
   nor depends on a module — it is just the documentation served on top of
   `openapi.json`. A product that needs the login back uses the recipe in
   [`template.md`](template.md#recipe-docs-protected-by-login).
5. **The kernel web loses session/login.** The session entity, the login flow, the
   route guard and the login page leave the template — they become part of the
   corresponding entry, installed via `module add` (the entry's web part + integration
   recipe in its README).
6. **The actor in ALS changes shape.** The old access/session functions of the context
   go out; in come `setActor(actor)`/`getActor()` (once, throws on the second call) and
   `setExtension`/`getExtension` (a generic bag keyed by symbol, owned by the entry that
   writes it). In the job context, the user field becomes `actorId: string | null`.
7. **Kernel migration numbering restarts.** The kernel baseline restarts at
   `0000_kernel_baseline.sql`; entries now generate their own migrations in the product
   (`drizzle-kit generate`, tables as TS + manual SQL only for trigger/function) instead
   of bringing ready-made numbered SQL.

### Child migration steps (`copier update` from v0.2.x)

1. Clean `git status`, then `copier update` (or `copier update --vcs-ref v1.0.0`).
2. For each platform module already present in the product: `pnpm platform module adopt
<entry> --version <current-version>` — records the `.platform-modules.lock` without
   touching any file.
3. Resolve the `_journal.json` merge as usual (see
   [`migration numbering`](template.md#migrations-ad-015)).
4. `pnpm install`.
5. `pnpm contract` (regenerates `openapi.json` + client with the new
   `ACCESS_REQUIREMENT` format and the affected routes).
6. Rewrite any product-owned guard/decorator that read the old access keys to use
   `ACCESS_REQUIREMENT`.
7. If the product correlates logs by `sessionId`, add your own extension in the request
   context and register it explicitly in the log fields — the kernel no longer restores
   that field on its own.
8. If `/docs` must stay behind login, apply the recipe from
   [`template.md`](template.md#recipe-docs-protected-by-login).
9. Run the migrations (`pnpm --filter api db:migrate:run`).

## v0.2.0

The five points that used to require editing a platform file are now
slot/registry/port — see [`template.md`](template.md).

### Breaking changes

1. **`attendsGuests` → `servesClients`** — column `identity.users.attends_guests` becomes
   `serves_clients` (migration `0004_identity_serves_clients.sql`). Step: rename the
   field in every `createUser`/`updateUser`/`listUsers` call in your product.
2. **Upload profile names** — `feedback-attachment` becomes `multi` (migration
   `0005_attachment_generic_upload_profiles.sql`); `credit-receipt`,
   `accommodation-type-image` and `report-artifact` cease to exist. Renamed env vars:
   `ATTACHMENT_FEEDBACK_MAX_FILE_BYTES`/`ATTACHMENT_FEEDBACK_MAX_TOTAL_BYTES` →
   `ATTACHMENT_MULTI_MAX_FILE_BYTES`/`ATTACHMENT_MULTI_MAX_TOTAL_BYTES`;
   `ATTACHMENT_REPORT_MAX_BYTES` was removed. Step: update the `.env` and any upload
   in your product that still uses the old names.
3. **`Mailer` became a transport-only port** — `send({ to, subject, html,
idempotencyKey? })`; rendering left the mailer. Step: if your product has its own
   `Mailer`, implement only `send`; switch test fakes to
   `{ send: jest.fn() }`.
4. **Template source shape changed** — from a loose `{ template, templateDir, subject }`
   to `{ type, catalog, email? }` (`email` carries `template`, `templateDir?`,
   `subject`, `recipient?`, `view?`). Step: rewrite every `register(...)` your
   product makes on `NotificationTemplateSourceRegistry` to the new shape.
5. **`access-catalog` gained `profiles`** — `GET /v1/access-catalog` now also responds
   with `profiles: [{ key, label, assignable }]`. Step: regenerate the client
   (`pnpm contract`) before consuming the route.

### Child migration steps (`copier update` from v0.1.0)

1. Clean `git status`, then `copier update` (or `copier update --vcs-ref v0.2.0`).
2. Resolve the `apps/api/drizzle/migrations/meta/_journal.json` merge: if
   `pnpm --filter api db:check:journal` fails because of the `0004`/`0005` entries
   received from the platform, re-stamp their `when` to a value greater than that of the
   last migration already applied in the child, preserving the order between `0004` and
   `0005` (see [`template.md`](template.md#migrations-ad-015)).
3. `pnpm install`.
4. `pnpm contract` (regenerates `openapi.json` + the Kubb client with the `profiles` field).
5. Update the mailer fakes in the product's tests to `{ send: jest.fn() }` and the
   registered template sources to `{ type, catalog, email? }`.
6. Update the product's upload env vars (`ATTACHMENT_MULTI_MAX_FILE_BYTES`/
   `ATTACHMENT_MULTI_MAX_TOTAL_BYTES`; remove `ATTACHMENT_FEEDBACK_*` and
   `ATTACHMENT_REPORT_MAX_BYTES`).
7. Run the migrations (`pnpm --filter api db:migrate:run`) to apply `0004`/`0005`.
