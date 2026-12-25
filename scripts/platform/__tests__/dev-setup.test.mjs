import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"
import { devSetup, readEnv, setEnv, slugify } from "../../dev-setup.mjs"

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const roots = []
after(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true })
})

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    stdio: "pipe",
  })

// O checkout tem os exemplos e o script de porta reais do shell pedido.
function checkout(stack = "vite") {
  const main = realpathSync(mkdtempSync(path.join(tmpdir(), "dev-setup-")))
  roots.push(main)
  const shell = path.join(ROOT, `apps/web-${stack}`)
  for (const [from, to] of [
    [path.join(ROOT, "apps/api/.env.example"), "apps/api/.env.example"],
    [path.join(shell, ".env.example"), "apps/web/.env.example"],
    [path.join(shell, "scripts/dev-port.mjs"), "apps/web/scripts/dev-port.mjs"],
  ])
    cpSync(from, path.join(main, to))
  writeFileSync(path.join(main, "apps/web/package.json"), "{}")
  writeFileSync(path.join(main, "pnpm-workspace.yaml"), "")
  writeFileSync(
    path.join(main, ".gitignore"),
    ".env*\n!.env.example\n.worktrees\nnode_modules\n"
  )
  git(main, "init", "-q")
  git(main, "add", "-A")
  git(main, "commit", "-qm", "x")
  return main
}
const worktree = (main, name) => {
  const dir = path.join(main, ".worktrees", name)
  git(main, "worktree", "add", "-q", dir, "-b", name)
  return dir
}

// git e node rodam de verdade; docker e pnpm só ficam registrados.
function setup(cwd, argv = [], { databases = [] } = {}) {
  const calls = []
  const exec = (command, args, options) => {
    if (command === "git" || command === process.execPath) {
      const result = spawnSync(command, args, {
        encoding: "utf8",
        cwd: options.cwd,
      })
      return { ...result, status: result.status ?? 1 }
    }
    calls.push({ line: [command, ...args].join(" "), cwd: options.cwd })
    const found = databases.some((name) => args.at(-1).includes(`'${name}'`))
    return { status: 0, stdout: found ? "1\n" : "", stderr: "" }
  }
  devSetup({ argv, cwd, exec, log: () => {} })
  return calls
}
const env = (root, rel) => {
  const text = readFileSync(path.join(root, rel), "utf8")
  return (key) => readEnv(text, key)
}

test("setEnv troca a chave ativa, não a comentada, e slugify dá um prefixo de cookie válido", () => {
  assert.equal(setEnv("A=1\n# B=x\n", "A", "$&"), "A=$&\n# B=x\n")
  assert.equal(setEnv("# B=x\n", "B", "2"), "# B=x\nB=2\n")
  assert.match(slugify("feat/Nova_Tela--2"), /^[a-z0-9]+(-[a-z0-9]+)*$/)
})

for (const [stack, port] of [
  ["vite", 5173],
  ["next", 3001],
])
  test(`checkout principal (${stack}): .env do exemplo com a origem do web, infra e migrations`, () => {
    const main = checkout(stack)
    const calls = setup(main)
    const api = env(main, "apps/api/.env")
    assert.equal(api("WEB_ORIGIN"), `http://localhost:${port}`)
    assert.equal(api("PORT"), "3000")
    assert.ok(existsSync(path.join(main, "apps/web/.env")))
    assert.deepEqual(
      calls.map(({ line }) => line),
      [
        "pnpm install --frozen-lockfile",
        "docker compose up -d --wait postgres redis",
        "pnpm --filter api db:migrate:run",
      ]
    )
  })

test("checkout principal: as portas do Compose no .env da raiz chegam às URLs da api", () => {
  const main = checkout()
  writeFileSync(
    path.join(main, ".env"),
    "POSTGRES_HOST_PORT=5433\nREDIS_HOST_PORT=6380\n"
  )
  setup(main)
  const api = env(main, "apps/api/.env")
  assert.equal(new URL(api("DATABASE_URL")).port, "5433")
  assert.equal(new URL(api("REDIS_URL")).port, "6380")
})

test("repetir mantém o .env editado; --force regrava", () => {
  const main = checkout()
  setup(main)
  const file = path.join(main, "apps/api/.env")
  writeFileSync(file, setEnv(readFileSync(file, "utf8"), "LOG_LEVEL", "warn"))
  setup(main)
  assert.equal(env(main, "apps/api/.env")("LOG_LEVEL"), "warn")
  setup(main, ["--force"])
  assert.equal(env(main, "apps/api/.env")("LOG_LEVEL"), "debug")
})

for (const [stack, prefix] of [
  ["vite", "VITE"],
  ["next", "NEXT_PUBLIC"],
])
  test(`worktree (${stack}): portas, banco, Redis e cookie próprios sobre os containers do principal`, () => {
    const main = checkout(stack)
    setup(main)
    const mainApi = path.join(main, "apps/api/.env")
    writeFileSync(
      mainApi,
      setEnv(readFileSync(mainApi, "utf8"), "SECRET", "kept")
    )
    const dir = worktree(main, "feat-x")
    mkdirSync(path.join(dir, "node_modules"))
    const calls = setup(dir)

    const api = env(dir, "apps/api/.env")
    const web = env(dir, "apps/web/.env")
    const webPort = Number(new URL(api("WEB_ORIGIN")).port)
    assert.ok(webPort >= 5200 && webPort < 5250)
    assert.equal(Number(api("PORT")), webPort - 1900)
    assert.equal(web(`${prefix}_API_URL`), `http://localhost:${api("PORT")}`)
    assert.equal(new URL(api("DATABASE_URL")).pathname, "/devdb_feat_x")
    assert.match(new URL(api("REDIS_URL")).pathname, /^\/([1-9]|1[0-5])$/)
    assert.equal(api("COOKIE_PREFIX"), "feat-x")
    assert.equal(web(`${prefix}_COOKIE_PREFIX`), "feat-x")
    assert.equal(api("SECRET"), "kept")

    const docker = calls.filter(({ line }) => line.startsWith("docker"))
    assert.ok(docker.every(({ cwd }) => cwd === main))
    assert.ok(docker.some(({ line }) => line.includes("create database")))
    assert.equal(calls.at(-1).cwd, dir)

    const again = setup(dir, [], { databases: ["devdb_feat_x"] })
    assert.ok(!again.some(({ line }) => line.includes("create database")))
  })

test("worktree com --shared-db: porta própria, banco e sessão do principal", () => {
  const main = checkout()
  setup(main)
  const dir = worktree(main, "feat-y")
  const calls = setup(dir, ["--shared-db"])
  const api = env(dir, "apps/api/.env")
  assert.equal(new URL(api("DATABASE_URL")).pathname, "/devdb")
  assert.equal(api("COOKIE_PREFIX"), undefined)
  assert.ok(!calls.some(({ line }) => line.includes("psql")))
})

test("opção desconhecida e passo que falha param com mensagem", () => {
  const main = checkout()
  assert.throws(() => setup(main, ["--sed"]), /--sed/)
  const exec = (command, args, options) =>
    command === "docker"
      ? { status: 1, stdout: "", stderr: "" }
      : command === "pnpm"
        ? { status: 0, stdout: "", stderr: "" }
        : spawnSync(command, args, { encoding: "utf8", cwd: options.cwd })
  assert.throws(
    () => devSetup({ cwd: main, exec, log: () => {} }),
    /local-environment\.md/
  )
})
