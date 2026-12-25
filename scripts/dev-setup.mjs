#!/usr/bin/env node
// `pnpm dev:setup` — deixa o checkout pronto para `pnpm dev`: .env da api e do web, dependências,
// Postgres e Redis no ar, migrations aplicadas. Repetir é seguro: o que já existe fica.
//
// Num worktree o perfil deriva dos .env do checkout principal, com portas, índice do Redis, prefixo
// de cookie e banco próprios, sobre os mesmos containers: o Compose nomeia o projeto pelo diretório,
// então ele roda sempre a partir do checkout principal, senão cada worktree subiria um Postgres seu.
//
//   --force      regrava os .env a partir do modelo
//   --shared-db  num worktree, usa o banco e a sessão do checkout principal
//   --seed       roda `db:seed` no fim
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const API_WORKTREE_BASE = 3300
const WEB_WORKTREE_BASE = 5200
const REDIS_DATABASES = 16
const FLAGS = new Set(["--force", "--shared-db", "--seed"])

class SetupError extends Error {}

const defaultExec = (command, args, { capture = false, ...options } = {}) => {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: capture ? "pipe" : "inherit",
    ...options,
  })
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  }
}

export const readEnv = (text, key) =>
  new RegExp(`^${key}=(.*)$`, "m").exec(text)?.[1].trim()

export const setEnv = (text, key, value) => {
  const line = new RegExp(`^${key}=.*$`, "m")
  return line.test(text)
    ? text.replace(line, () => `${key}=${value}`)
    : `${text.trimEnd()}\n${key}=${value}\n`
}

export const slugify = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "worktree"

const withPath = (url, pathname) => {
  const parsed = new URL(url)
  parsed.pathname = pathname
  return parsed.toString()
}

// O que muda num worktree. `offset` vem da porta que o próprio script de dev do web calcula: uma
// conta só, senão .env e servidor divergiriam.
export function worktreeProfile({ slug, webPort, apiEnv, sharedDb }) {
  const offset = webPort - WEB_WORKTREE_BASE
  const apiPort = API_WORKTREE_BASE + offset
  const values = { PORT: apiPort, WEB_ORIGIN: `http://localhost:${webPort}` }
  const redis = readEnv(apiEnv, "REDIS_URL")
  if (redis)
    values.REDIS_URL = withPath(
      redis,
      `/${1 + (offset % (REDIS_DATABASES - 1))}`
    )
  let database
  if (!sharedDb) {
    const main = readEnv(apiEnv, "DATABASE_URL")
    if (!main)
      throw new SetupError("DATABASE_URL ausente no .env do checkout principal")
    // 63 bytes é o teto de um identificador no Postgres
    const name = `${new URL(main).pathname.slice(1)}_${slug.replaceAll("-", "_")}`
    database = name.slice(0, 63)
    values.DATABASE_URL = withPath(main, `/${database}`)
    // cookie de localhost não é isolado por porta: banco próprio pede sessão própria
    values.COOKIE_PREFIX = slug
  }
  return { api: values, apiUrl: `http://localhost:${apiPort}`, database }
}

// Checkout principal: as portas do host que o `.env` da raiz dá ao Compose valem também para as
// URLs da api, senão ela conectaria no Postgres de outro produto.
export function mainProfile({ webPort, apiEnv, composeEnv }) {
  const values = { WEB_ORIGIN: `http://localhost:${webPort}` }
  for (const [key, portKey] of [
    ["DATABASE_URL", "POSTGRES_HOST_PORT"],
    ["REDIS_URL", "REDIS_HOST_PORT"],
  ]) {
    const port = readEnv(composeEnv, portKey)
    const current = readEnv(apiEnv, key)
    if (!port || !current) continue
    const url = new URL(current)
    url.port = port
    values[key] = url.toString()
  }
  return { api: values }
}

const applyValues = (text, values) =>
  Object.entries(values).reduce((acc, [k, v]) => setEnv(acc, k, v), text)

export function devSetup({
  argv = [],
  cwd = process.cwd(),
  exec = defaultExec,
  log = console.log,
} = {}) {
  const unknown = argv.find((arg) => !FLAGS.has(arg))
  if (unknown) throw new SetupError(`opção desconhecida: ${unknown}`)
  const force = argv.includes("--force")
  const sharedDb = argv.includes("--shared-db")

  const must = (what, command, args, options) => {
    const result = exec(command, args, options)
    if (result.status !== 0)
      throw new SetupError(
        `${what} falhou${result.stderr ? `: ${result.stderr.trim()}` : ""}`
      )
    return result.stdout.trim()
  }
  const capture = (what, command, args, dir = cwd) =>
    must(what, command, args, { cwd: dir, capture: true })

  const here = capture("git", "git", ["rev-parse", "--show-toplevel"])
  const main = path.dirname(
    capture("git", "git", [
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ])
  )
  const isWorktree = here !== main

  const web = ["apps/web", "apps/web-vite"].find((dir) =>
    existsSync(path.join(here, dir, "package.json"))
  )
  if (!web) throw new SetupError("apps/web não encontrado")
  const files = { api: "apps/api/.env", web: `${web}/.env` }
  const at = (root, rel) => path.join(root, rel)
  const webPort = Number(
    capture(
      "porta do web",
      process.execPath,
      ["scripts/dev-port.mjs"],
      at(here, web)
    )
  )

  // O modelo: o .env do checkout principal, senão o exemplo versionado.
  const template = (rel) => {
    const file = [at(main, rel), `${at(here, rel)}.example`].find(
      (candidate, i) => (i > 0 || isWorktree) && existsSync(candidate)
    )
    if (!file) throw new SetupError(`${rel}.example não encontrado`)
    return readFileSync(file, "utf8")
  }

  const apiTemplate = template(files.api)
  const profile = isWorktree
    ? worktreeProfile({
        slug: slugify(path.basename(here)),
        webPort,
        apiEnv: apiTemplate,
        sharedDb,
      })
    : mainProfile({
        webPort,
        apiEnv: apiTemplate,
        composeEnv: existsSync(at(here, ".env"))
          ? readFileSync(at(here, ".env"), "utf8")
          : "",
      })

  const existing = [files.api, files.web].filter((rel) =>
    existsSync(at(here, rel))
  )
  if (isWorktree && !force && existing.length === 1)
    throw new SetupError(
      `${existing[0]} já existe e o outro .env não — os dois saem do mesmo perfil; rode com --force para regravá-los`
    )

  const write = (rel, values) => {
    if (existsSync(at(here, rel)) && !force) {
      log(`= ${rel} já existe, mantido`)
      return
    }
    writeFileSync(at(here, rel), applyValues(template(rel), values))
    log(`+ ${rel}`)
  }
  write(files.api, profile.api)
  const webTemplate = template(files.web)
  const prefix = readEnv(webTemplate, "NEXT_PUBLIC_API_URL")
    ? "NEXT_PUBLIC"
    : "VITE"
  write(files.web, {
    ...(profile.apiUrl ? { [`${prefix}_API_URL`]: profile.apiUrl } : {}),
    ...(profile.api.COOKIE_PREFIX
      ? { [`${prefix}_COOKIE_PREFIX`]: profile.api.COOKIE_PREFIX }
      : {}),
  })

  if (!existsSync(at(here, "node_modules")))
    must("pnpm install", "pnpm", ["install", "--frozen-lockfile"], {
      cwd: here,
    })

  must(
    "docker compose (Docker no ar? porta ocupada por outro produto? docs/dev/local-environment.md)",
    "docker",
    ["compose", "up", "-d", "--wait", "postgres", "redis"],
    { cwd: main }
  )

  // O que vale é o .env em disco: ele pode ter sido mantido de uma rodada anterior.
  const apiEnv = readFileSync(at(here, files.api), "utf8")
  const url = new URL(readEnv(apiEnv, "DATABASE_URL"))
  const database = url.pathname.slice(1)
  const mainUrl = new URL(readEnv(apiTemplate, "DATABASE_URL"))
  if (isWorktree && url.pathname !== mainUrl.pathname) {
    if (!/^\w+$/.test(database))
      throw new SetupError(`nome de banco inesperado: ${database}`)
    const psql = (sql) =>
      capture(
        "psql",
        "docker",
        [
          ...["compose", "exec", "-T", "postgres", "psql"],
          ...["-U", mainUrl.username, "-d", mainUrl.pathname.slice(1)],
          ...["-tAc", sql],
        ],
        main
      )
    if (
      psql(`select 1 from pg_database where datname = '${database}'`) !== "1"
    ) {
      psql(`create database "${database}"`)
      log(`+ banco ${database}`)
    }
  }

  must("migrations", "pnpm", ["--filter", "api", "db:migrate:run"], {
    cwd: here,
  })
  if (argv.includes("--seed"))
    must("seed", "pnpm", ["--filter", "api", "db:seed"], { cwd: here })

  log(`
pronto — rode \`pnpm dev\`
  web    ${readEnv(apiEnv, "WEB_ORIGIN")}
  api    http://localhost:${readEnv(apiEnv, "PORT")}
  banco  ${database}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    devSetup({ argv: process.argv.slice(2) })
  } catch (err) {
    if (!(err instanceof SetupError)) throw err
    console.error(err.message)
    process.exitCode = 1
  }
}
