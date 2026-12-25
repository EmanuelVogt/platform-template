import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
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
import { after, test } from "node:test"
import { addCommand } from "../lib/commands/add.mjs"
import { updateCommand } from "../lib/commands/update.mjs"
import { EXIT_CODES } from "../lib/exit-codes.mjs"

const MODULE = "apps/api/src/modules/alpha"
const REACT = "apps/web/src/entities/alpha/react"
const JOURNAL = "apps/api/drizzle/migrations/meta/_journal.json"

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    stdio: "pipe",
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  })

const write = (root, files) => {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(root, rel)
    if (content === null) rmSync(file)
    else {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, content)
    }
  }
}
const commit = (cwd, message) => {
  git(cwd, "add", "-A")
  git(cwd, "commit", "-qm", message)
}
const lines = (...changes) => {
  const out = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`)
  for (const [n, text] of changes) out[n - 1] = text
  return `${out.join("\n")}\n`
}
const manifest = (version, extra = {}) =>
  JSON.stringify({ name: "alpha", version, ...extra })

const roots = []
const clones = new Set()
after(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true })
  for (const ref of clones)
    rmSync(
      path.join(
        tmpdir(),
        "platform-catalog",
        createHash("sha1").update(ref).digest("hex").slice(0, 12)
      ),
      { recursive: true, force: true }
    )
})
const temp = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), name))
  roots.push(dir)
  return dir
}

// Um template de verdade: v1.0.0 lança alpha@1.0.0, v2.0.0 lança alpha@1.1.0.
const origin = temp("update-origin-")
git(origin, "init", "-q", "-b", "main")
git(origin, "config", "uploadpack.allowfilter", "true")
write(origin, {
  "catalog/alpha/module.json": manifest("1.0.0", {
    customMigrations: ["01_first.sql"],
    env: [{ name: "ALPHA_A", example: "a" }],
  }),
  "catalog/alpha/CHANGELOG.md": "## [1.0.0]\n\nADV-20260101-01\n",
  "catalog/alpha/api/untouched.ts": "old\n",
  "catalog/alpha/api/edited.ts": lines(),
  "catalog/alpha/api/clash.ts": lines(),
  "catalog/alpha/api/gone.ts": "gone\n",
  "catalog/alpha/api/dropped-by-product.ts": "old\n",
  "catalog/alpha/api/stable.ts": "stable\n",
  "catalog/alpha/web/react/view.tsx": "old\n",
  "catalog/alpha/migrations/custom/01_first.sql": "select 1;\n",
})
commit(origin, "one")
git(origin, "tag", "v1.0.0")
git(origin, "tag", "catalog/alpha@1.0.0")
write(origin, {
  "catalog/alpha/module.json": manifest("1.1.0", {
    customMigrations: ["01_first.sql", "02_second.sql"],
    env: [
      { name: "ALPHA_A", example: "a" },
      { name: "ALPHA_B", example: "b" },
    ],
  }),
  "catalog/alpha/CHANGELOG.md":
    "## [1.1.0]\n\nADV-20260202-01\n\n## [1.0.0]\n\nADV-20260101-01\n",
  "catalog/alpha/api/untouched.ts": "new\n",
  "catalog/alpha/api/edited.ts": lines([2, "catalog"]),
  "catalog/alpha/api/clash.ts": lines([6, "catalog"]),
  "catalog/alpha/api/gone.ts": null,
  "catalog/alpha/api/added.ts": "added\n",
  "catalog/alpha/api/dropped-by-product.ts": "new\n",
  "catalog/alpha/web/react/view.tsx": "new\n",
  "catalog/alpha/migrations/custom/02_second.sql": "select 2;\n",
})
commit(origin, "two")
git(origin, "tag", "v2.0.0")
git(origin, "tag", "catalog/alpha@1.1.0")

// git roda de verdade; drizzle só registra no journal, o resto do pnpm responde 0.
// Como o `db:check:journal` de um produto com `origin`: toda migration tem de estar no lock.
const journalAcceptsLock = (child) => {
  const { entries } = JSON.parse(
    readFileSync(path.join(child, JOURNAL), "utf8")
  )
  const { modules } = JSON.parse(
    readFileSync(path.join(child, ".platform-modules.lock"), "utf8")
  )
  const known = Object.values(modules).flatMap((entry) => entry.migrations)
  return entries.every(({ tag }) => known.includes(`${tag}.sql`))
}
const makeRun = (child, { failJournal = false } = {}) => {
  const calls = []
  const run = (command, args, options) => {
    calls.push([command, ...args].join(" "))
    if (command === "git") {
      const result = spawnSync(command, args, { encoding: "utf8", ...options })
      return { ...result, status: result.status ?? 1 }
    }
    if (args.includes("--custom")) {
      const file = path.join(child, JOURNAL)
      const journal = JSON.parse(readFileSync(file, "utf8"))
      const idx = journal.entries.length
      journal.entries.push({
        idx,
        tag: `${String(idx).padStart(4, "0")}_${args.at(-1)}`,
      })
      writeFileSync(file, JSON.stringify(journal))
    }
    const journal = args.includes("db:check:journal")
    const refused = journal && (failJournal || !journalAcceptsLock(child))
    return { status: refused ? 1 : 0, stdout: "", stderr: "" }
  }
  return { run, calls }
}

const quiet = async (fn) => {
  const original = [process.stdout.write, process.stderr.write]
  let output = ""
  const capture = (chunk) => {
    output += chunk
    return true
  }
  process.stdout.write = capture
  process.stderr.write = capture
  try {
    return { code: await fn(), output }
  } finally {
    ;[process.stdout.write, process.stderr.write] = original
  }
}

const refAt = (tag) => {
  const ref = `file://${origin}#${tag}`
  clones.add(ref)
  return ref
}
refAt("catalog/alpha@1.0.0")

async function product({ edits = {}, install = {} } = {}) {
  const child = temp("update-child-")
  git(child, "init", "-q")
  write(child, {
    ".copier-answers.yml": `_src_path: file://${origin}\n_commit: v2.0.0\n`,
    ".gitignore": "apps/api/.env\n",
    "apps/api/.env.example": "PORT=3000\n",
    [JOURNAL]: JSON.stringify({ entries: [] }),
  })
  const added = await quiet(() =>
    addCommand({
      name: "alpha",
      options: { "catalog-ref": refAt("v1.0.0"), ...install },
      cwd: child,
      run: makeRun(child).run,
    })
  )
  assert.equal(added.code, EXIT_CODES.OK, added.output)
  write(child, edits)
  commit(child, "installed")
  return child
}
refAt("v2.0.0")

const update = async (cwd, options = {}, runOptions) => {
  const { run, calls } = makeRun(cwd, runOptions)
  const result = await quiet(() =>
    updateCommand({ name: "alpha", options, cwd, run })
  )
  return { ...result, calls }
}
const read = (child, rel) => readFileSync(path.join(child, rel), "utf8")
const lockOf = (child) =>
  JSON.parse(read(child, ".platform-modules.lock")).modules.alpha

test("troca o que o produto não tocou, junta o que ele editou e só aplica a migration nova", async () => {
  const child = await product({
    edits: {
      [`${MODULE}/edited.ts`]: lines([11, "product"]),
      [`${MODULE}/dropped-by-product.ts`]: null,
    },
  })
  const { code, output, calls } = await update(child)
  assert.equal(code, EXIT_CODES.OK, output)

  assert.equal(read(child, `${MODULE}/untouched.ts`), "new\n")
  assert.equal(read(child, `${MODULE}/added.ts`), "added\n")
  assert.equal(
    read(child, `${MODULE}/edited.ts`),
    lines([2, "catalog"], [11, "product"])
  )
  assert.ok(!existsSync(path.join(child, `${MODULE}/gone.ts`)))
  assert.ok(!existsSync(path.join(child, `${MODULE}/dropped-by-product.ts`)))
  assert.equal(read(child, `${REACT}/view.tsx`), "new\n")

  assert.match(read(child, "apps/api/.env.example"), /ALPHA_A=a\nALPHA_B=b/)
  assert.match(read(child, "apps/api/.env"), /# alpha\nALPHA_A=a\nALPHA_B=b/)

  const lock = lockOf(child)
  assert.equal(lock.version, "1.1.0")
  assert.equal(lock.entryTag, "catalog/alpha@1.1.0")
  assert.deepEqual(lock.migrations, [
    "0000_alpha_first.sql",
    "0001_alpha_second.sql",
  ])
  assert.equal(
    read(child, "apps/api/drizzle/migrations/0001_alpha_second.sql"),
    "select 2;\n"
  )
  // a edição do produto continua reconhecível como edição
  const hash = (text) => createHash("sha256").update(text).digest("hex")
  const recorded = lock.files.find((f) => f.path.endsWith("edited.ts")).sha256
  assert.equal(recorded, hash(lines([2, "catalog"])))
  assert.ok(!lock.files.some((f) => f.path.endsWith("dropped-by-product.ts")))

  assert.match(output, /ADV-20260202-01/)
  assert.doesNotMatch(output, /ADV-20260101-01/)
  assert.ok(calls.includes("pnpm contract"))
  assert.ok(calls.includes(`pnpm vitest run --project api ${MODULE}`))

  const again = await update(child)
  assert.equal(again.code, EXIT_CODES.OK)
  assert.match(again.output, /já está na versão/)
})

test("conflito: para antes de migration e lock, --continue só segue com tudo resolvido", async () => {
  const child = await product({
    edits: { [`${MODULE}/clash.ts`]: lines([6, "product"]) },
  })
  const first = await update(child)
  assert.equal(first.code, EXIT_CODES.MERGE_CONFLICT)
  assert.match(first.output, /conflito: .*clash\.ts/)
  assert.match(read(child, `${MODULE}/clash.ts`), /^<{7} produto$/m)
  assert.equal(lockOf(child).version, "1.0.0")
  assert.ok(!first.calls.some((call) => call.includes("drizzle-kit")))

  const early = await update(child, { continue: true })
  assert.equal(early.code, EXIT_CODES.MERGE_CONFLICT)

  write(child, { [`${MODULE}/clash.ts`]: lines([6, "both"]) })
  const done = await update(child, { continue: true })
  assert.equal(done.code, EXIT_CODES.OK, done.output)
  assert.equal(read(child, `${MODULE}/clash.ts`), lines([6, "both"]))
  assert.equal(lockOf(child).version, "1.1.0")
})

test("um arquivo do produto no lugar de um novo do catálogo não é sobrescrito", async () => {
  const child = await product({ edits: { [`${MODULE}/added.ts`]: "mine\n" } })
  const { code, output } = await update(child)
  assert.equal(code, EXIT_CODES.MERGE_CONFLICT)
  assert.match(output, /compare à mão/)
  assert.equal(read(child, `${MODULE}/added.ts`), "mine\n")
})

test("arquivo que saiu do catálogo mas foi editado fica, com aviso", async () => {
  const child = await product({ edits: { [`${MODULE}/gone.ts`]: "mine\n" } })
  const { code, output } = await update(child)
  assert.equal(code, EXIT_CODES.OK)
  assert.equal(read(child, `${MODULE}/gone.ts`), "mine\n")
  assert.match(output, /mantido porque o produto o editou/)
})

test("migration recusada: o lock volta ao que era", async () => {
  const child = await product()
  const { code, output } = await update(child, {}, { failJournal: true })
  assert.equal(code, EXIT_CODES.MIGRATION_FAILURE)
  assert.match(output, /o lock não mudou/)
  assert.equal(
    git(child, "diff", "--name-only", "--", ".platform-modules.lock"),
    ""
  )
})

test("--no-web-react da instalação continua valendo", async () => {
  const child = await product({ install: { "no-web-react": true } })
  const { code, output } = await update(child)
  assert.equal(code, EXIT_CODES.OK, output)
  assert.ok(!existsSync(path.join(child, REACT)))
})

test("--dry-run e árvore suja não escrevem nada", async () => {
  const child = await product()
  const dry = await update(child, { "dry-run": true })
  assert.equal(dry.code, EXIT_CODES.OK)
  assert.match(dry.output, /atualizar: .*untouched\.ts/)
  assert.match(dry.output, /migração nova: 02_second\.sql/)
  assert.equal(git(child, "status", "--porcelain"), "")

  write(child, { "wip.txt": "x" })
  const dirty = await update(child)
  assert.equal(dirty.code, EXIT_CODES.DESTINATION_EXISTS)
  assert.equal(read(child, `${MODULE}/untouched.ts`), "old\n")
})

test("recusa quando um módulo instalado não aceita a versão nova", async () => {
  const child = await product()
  const lockFile = path.join(child, ".platform-modules.lock")
  const lock = JSON.parse(readFileSync(lockFile, "utf8"))
  lock.modules.beta = { version: "1.0.0", files: [] }
  writeFileSync(lockFile, JSON.stringify(lock))
  commit(child, "beta")
  const catalog = path.join(temp("update-local-"), "catalog")
  write(catalog, {
    "alpha/module.json": manifest("1.1.0"),
    "beta/module.json": JSON.stringify({
      name: "beta",
      version: "1.0.0",
      dependsOn: [{ name: "alpha", range: "<1.1.0" }],
    }),
  })
  const { code, output } = await update(child, { "catalog-ref": catalog })
  assert.equal(code, EXIT_CODES.MISSING_DEPS)
  assert.match(output, /beta pede alpha@<1\.1\.0/)
})
