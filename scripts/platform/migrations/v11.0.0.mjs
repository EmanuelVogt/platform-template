import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

// A migration `kernel_outbox_seq` nasce no template como `0002_`, logo depois da
// baseline do kernel. No produto esse índice já é de um módulo ou de negócio: o
// `copier update` deixa conflito no journal e no `0002_snapshot.json`, e resolver
// à mão quebra a cadeia de snapshots do drizzle-kit. Este script devolve os dois
// ao estado do produto (HEAD) e gera a migration de novo no fim da cadeia dele,
// com o SQL do template (que numera as linhas existentes).

const SLUG = "kernel_outbox_seq"
const RECEIVED_TAG = `0002_${SLUG}`
const MIGRATIONS = "apps/api/drizzle/migrations"

function defaultExec(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" })
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  }
}

function parseJournal(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function isSeqTag(tag) {
  return tag.replace(/^\d+_/, "") === SLUG
}

function snapshotName(idx) {
  return `${String(idx).padStart(4, "0")}_snapshot.json`
}

function snapshotHasSeq(metaDir, idx) {
  const file = path.join(metaDir, snapshotName(idx))
  if (!existsSync(file)) return false
  const snapshot = parseJournal(readFileSync(file, "utf8"))
  return snapshot?.tables?.["_kernel.outbox"]?.columns?.seq !== undefined
}

// Pronto = a cadeia do produto intacta, mais a migration do outbox no fim. É também
// o estado de um produto só com o kernel, em que o copier aplica sem conflito.
function isSettled(dir, headEntries) {
  const metaDir = path.join(dir, "meta")
  const current = parseJournal(
    readFileSync(path.join(metaDir, "_journal.json"), "utf8")
  )
  if (current === null || current.entries.length !== headEntries.length + 1) {
    return false
  }
  const last = current.entries.at(-1)
  return (
    headEntries.every((entry, i) => current.entries[i].tag === entry.tag) &&
    isSeqTag(last.tag) &&
    headEntries.every((entry) => entry.idx < last.idx) &&
    existsSync(path.join(dir, `${last.tag}.sql`)) &&
    snapshotHasSeq(metaDir, last.idx)
  )
}

export async function run({ cwd, log, exec = defaultExec }) {
  const dir = path.join(cwd, MIGRATIONS)
  const journalPath = path.join(dir, "meta", "_journal.json")
  if (!existsSync(journalPath)) return

  const show = (file) =>
    exec("git", ["show", `HEAD:${MIGRATIONS}/${file}`], cwd)
  const headJournal = show("meta/_journal.json")
  const head =
    headJournal.status === 0 ? parseJournal(headJournal.stdout) : null
  if (head === null) {
    throw new Error("não consegui ler o _journal.json do HEAD do produto")
  }
  if (head.entries.some((entry) => isSeqTag(entry.tag))) {
    log(`${SLUG}: já está no journal, nada a fazer`)
    return
  }
  if (isSettled(dir, head.entries)) {
    log(`${SLUG}: já está no fim da cadeia, nada a fazer`)
    return
  }

  const receivedPath = path.join(dir, `${RECEIVED_TAG}.sql`)
  if (!existsSync(receivedPath)) {
    throw new Error(
      `${RECEIVED_TAG}.sql não existe: rode o copier update para a v11.0.0 antes`
    )
  }
  const sql = readFileSync(receivedPath, "utf8")

  const snapshotPath = path.join(dir, "meta", snapshotName(2))
  const headSnapshot = show(`meta/${snapshotName(2)}`)
  if (headSnapshot.status === 0) {
    writeFileSync(snapshotPath, headSnapshot.stdout, "utf8")
  } else {
    rmSync(snapshotPath, { force: true })
  }
  writeFileSync(journalPath, headJournal.stdout, "utf8")

  const generated = exec(
    "pnpm",
    ["--filter", "api", "exec", "drizzle-kit", "generate", "--name", SLUG],
    cwd
  )
  const journal = parseJournal(readFileSync(journalPath, "utf8"))
  const created = journal.entries.slice(head.entries.length)
  if (generated.status !== 0 || created.length !== 1) {
    throw new Error(
      `drizzle-kit generate não criou a migration ${SLUG} (rode \`pnpm install\` ` +
        `e resolva os conflitos do copier antes): ${generated.stdout}${generated.stderr}`
    )
  }

  const [entry] = created
  const createdPath = path.join(dir, `${entry.tag}.sql`)
  const foreign = readFileSync(createdPath, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(
      (statement) => statement && !statement.includes(`"_kernel"."outbox`)
    )
  if (foreign.length > 0) {
    writeFileSync(journalPath, headJournal.stdout, "utf8")
    rmSync(createdPath)
    rmSync(path.join(dir, "meta", snapshotName(entry.idx)), { force: true })
    throw new Error(
      "o schema do produto tem mudança sem migration; gere a dela primeiro " +
        `(pnpm --filter api db:generate:product <nome>): ${foreign.join(" ")}`
    )
  }

  const lastWhen = Math.max(...head.entries.map((item) => item.when))
  entry.when = Math.max(entry.when, lastWhen + 1)
  writeFileSync(journalPath, `${JSON.stringify(journal, null, 2)}\n`, "utf8")
  if (createdPath !== receivedPath) rmSync(receivedPath)
  writeFileSync(createdPath, sql, "utf8")
  log(`${SLUG}: gerada como ${entry.tag} no fim da cadeia do produto`)
}
