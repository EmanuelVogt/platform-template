# Local dev environment

The app (`api` + `web`) runs on the host via `pnpm dev`. The infra (Postgres + Redis)
runs in containers via Docker, defined in the [`docker-compose.yml`](../../docker-compose.yml)
at the root.

## Prerequisites

- Supported platforms: macOS, Linux, WSL2 on Windows. Native Windows is not supported —
  `scripts/sync-agent-skills.mjs` mirrors the agent skills via symlinks.
- Docker Desktop (with WSL2 enabled on Windows).
- pnpm (`npm install -g pnpm@10.33.4`).
- Dependencies installed: `pnpm install` at the root.
- `apps/api/.env` copied from `apps/api/.env.example` (`cp apps/api/.env.example apps/api/.env`
  if it does not exist yet). `NODE_ENV` and `DATABASE_SSL` have no code default — the boot
  fails fast without them — and `.env.example` already sets both for local dev
  (`development` / `disable`). If an installed module declares its own required variable with
  no default (e.g. `identity`'s `BREACH_CHECK_ENABLED`), `module add` appends it to
  `.env.example` and it needs a real value before the app boots.
- `REDIS_URL` is optional: without it rate limits hold per instance only. The compose Redis
  keeps local dev on the same path as production.

## One command

```bash
pnpm dev:setup   # then: pnpm dev
```

It writes `apps/api/.env` and `apps/web/.env` from the examples, installs the dependencies, brings
up Postgres and Redis and applies the migrations. Repeating it is safe: an `.env` that exists is
kept (`--force` rewrites it), and `--seed` also runs `db:seed`. The sections below are the same steps
by hand.

**In a worktree** the same command derives the profile from the main checkout's `.env` files: its own
api and web ports, database (`<db>_<worktree>`), Redis index and cookie prefix, on the main checkout's
containers. `--shared-db` keeps the main checkout's database and session. Run it in the main checkout
first; the worktree needs its `.env` files to copy secrets from. The web port comes from the worktree
path (50 slots): two worktrees that land on the same one need a different name. The database stays
behind when the worktree is removed: `dropdb` it, or leave it for `docker compose down -v`.

## Bring up the infra

```bash
docker compose up -d        # brings up postgres (5432) and redis (6379)
docker compose ps           # checks the status (healthy)
docker compose logs -f      # follows the logs
```

Credentials (match `apps/api/.env.example`):

| Service  | Port | Connection                                            |
| -------- | ---- | ----------------------------------------------------- |
| Postgres | 5432 | `postgres://devuser:devpassword@localhost:5432/devdb` |
| Redis    | 6379 | `redis://:redis@localhost:6379`                       |

### Two products on one machine

The compose file pins no `container_name`: Compose prefixes containers, network and volumes
with the project name (the directory name, or `COMPOSE_PROJECT_NAME`), so each product gets
its own. Only the host ports collide. In the second product, create a `.env` at the repository
root — Compose reads it for interpolation; git ignores it — and move the host ports:

```bash
POSTGRES_HOST_PORT=5433
REDIS_HOST_PORT=6380
API_HOST_PORT=3001          # only for the containerized api service
```

Then point `apps/api/.env` at the same ports (`localhost:5433` in `DATABASE_URL`,
`localhost:6380` in `REDIS_URL`). To also run `pnpm dev` of both at once, change `PORT` in
`apps/api/.env` and the web's API URL (`VITE_API_URL` / `NEXT_PUBLIC_API_URL`) together; the
containerized api always listens on 3000 inside its container, whatever `PORT` says.

## Prepare the database

With the containers up (Postgres `healthy`):

```bash
pnpm --filter api db:migrate:run   # applies drizzle/migrations (creates the _kernel schema etc.)
pnpm --filter api db:seed          # optional: dev data from the installed modules
```

`db:seed` runs, in module-name order and one process each, every
`src/modules/<module>/testing/seeds/run.ts` an installed catalog entry ships; it stops at the
first failure, refuses any `NODE_ENV` other than `development`/`test`, and exits 1 naming the
searched path when no installed entry provides a dev seed. These runners live under `testing/`
so the production entrypoint (which only runs `dist/modules/*/seeds/bootstrap.js`) never picks
them up.

The `identity` entry's seed creates the master user. Set `SEED_MASTER_PASSWORD` in
`apps/api/.env` to choose its password; left empty, the seed generates a random one and prints
it once.

## Run the app

```bash
pnpm dev        # at the root — brings up api (3000) and web (5173)
```

## Useful compose commands

```bash
docker compose down       # stops the containers (keeps the data in the volumes)
docker compose down -v    # stops and DELETES the data (volumes postgres_data/redis_data)
docker compose restart    # restarts
```
