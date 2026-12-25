import { readFileSync } from "node:fs"
import path from "node:path"
import semver from "semver"
import { resolveCatalog } from "../catalog-source.mjs"
import { fetchRemoteAdvisories } from "../advisory-feed.mjs"
import { computePending, loadAdvisories, readLedger } from "../advisories.mjs"
import { advisoryIdDate, ageDays, isOverdue } from "../cadence.mjs"
import { EXIT_CODES } from "../exit-codes.mjs"
import { hasVendoredEntries, readLock } from "../lock.mjs"
import {
  computeTemplateStatus,
  formatTemplateStatus,
  listRemoteStableTags,
  parseInstalledVersion,
  readTemplateOrigin,
} from "../template-version.mjs"

// Entradas instaladas cuja versão no lock está abaixo da do catálogo no tag do
// kernel do produto — o mesmo catálogo que `module list` lê. Catálogo
// inacessível ou entrada ilegível não vira linha: status não adivinha.
function findStaleEntries({ cwd, lock, resolve }) {
  let catalog
  try {
    catalog = resolve(undefined, {
      copierAnswersPath: path.join(cwd, ".copier-answers.yml"),
    })
  } catch {
    return []
  }
  const stale = []
  for (const [name, entry] of Object.entries(lock.modules ?? {})) {
    const entryRoot = entry.variant
      ? path.join(catalog.root, name, entry.variant)
      : path.join(catalog.root, name)
    let available
    try {
      available = JSON.parse(
        readFileSync(path.join(entryRoot, "module.json"), "utf8")
      ).version
    } catch {
      continue
    }
    if (semver.valid(entry.version) && semver.lt(entry.version, available)) {
      stale.push({
        name: entry.variant ? `${name}/${entry.variant}` : name,
        installed: entry.version,
        available,
      })
    }
  }
  return stale
}

export function collectStatus({
  cwd,
  offline,
  fetchTags = listRemoteStableTags,
  fetchFeed = fetchRemoteAdvisories,
  now = Date.now(),
  resolve = resolveCatalog,
}) {
  const origin = readTemplateOrigin(path.join(cwd, ".copier-answers.yml"))
  let template
  if (!origin) {
    template = {
      source: undefined,
      error: ".copier-answers.yml ausente ou sem _src_path",
    }
  } else {
    let tags = []
    let error
    if (!offline) {
      try {
        tags = fetchTags(origin.source)
      } catch (err) {
        error = err.message
      }
    }
    template = {
      source: origin.source,
      ...computeTemplateStatus({ commit: origin.commit, tags }),
      error,
    }
    // `_commit` que não é `vX.Y.Z[-N-g<sha>]` (ex.: uma tag `catalog/<entrada>@x.y.z`
    // que dividia o commit do release) deixa o `installed` ilegível.
    if (origin.commit && !parseInstalledVersion(origin.commit)) {
      template.commitWarning = `_commit "${origin.commit}" não é uma tag vX.Y.Z — reescreva-o para a tag pedida em \`--vcs-ref\` (skill template-update)`
    }
  }

  // CAD-02: só busca o feed quando há tag(s) atrás — reaproveita a tagDate do feed
  // sem exigir novo fetch quando o produto já está atualizado. Ao contrário do hook
  // (FEED-03/04, silencioso), `status` é consulta explícita: uma falha do feed vira
  // `template.feedError` e arquivos remotos que não parseiam viram
  // `advisories.feedSkipped` — ambos aditivos, nunca substituem o resto da saída.
  let feedSkipped
  if (origin && !offline && template.behind?.length > 0 && template.latest) {
    try {
      const feed = fetchFeed(origin.source, template.latest, { now })
      if (feed?.tagDate) {
        template.latestPublishedDaysAgo = ageDays(
          feed.tagDate.slice(0, 10),
          now
        )
      }
      if (Array.isArray(feed?.skipped) && feed.skipped.length > 0) {
        feedSkipped = feed.skipped
      }
    } catch (err) {
      template.feedError = err.message
    }
  }

  const lock = readLock(path.join(cwd, ".platform-modules.lock"))
  const modules = Object.entries(lock.modules ?? {}).map(([name, entry]) => ({
    name: entry.variant ? `${name}/${entry.variant}` : name,
    version: entry.version,
  }))

  const staleEntries =
    origin && !offline && modules.length > 0
      ? findStaleEntries({ cwd, lock, resolve })
      : []

  const templateVersion = origin
    ? parseInstalledVersion(origin.commit)?.version
    : undefined
  const advisoriesDir = path.join(cwd, "docs", "advisories")
  let advisories
  try {
    const { noLock, pending } = computePending(
      lock,
      loadAdvisories(advisoriesDir),
      readLedger(path.join(advisoriesDir, "APPLIED.md")),
      { templateVersion }
    )
    advisories = {
      // The adopt nudge only makes sense when a vendored entry exists to be registered.
      noLock: noLock && hasVendoredEntries(cwd),
      pending: pending.map((a) => toStatusAdvisory(a, now)),
    }
  } catch (err) {
    advisories = { noLock: false, pending: [], error: err.message }
  }
  if (feedSkipped) advisories.feedSkipped = feedSkipped

  return { template, modules, staleEntries, advisories }
}

// CAD-01: idade só é significativa contra a cadência de kernel — advisories de
// entrada seguem sem os campos novos (chaves aditivas).
function toStatusAdvisory(a, now) {
  const base = {
    id: a.id,
    kind: a.kind,
    severity: a.severity,
    module: a.module,
  }
  if (a.module !== "kernel") return base
  const idDate = advisoryIdDate(a.id)
  if (!idDate) return base
  const days = ageDays(idDate, now)
  return { ...base, ageDays: days, overdue: isOverdue(a.kind, days) }
}

function formatModules(modules) {
  if (modules.length === 0) return "modules: nenhum instalado"
  const list = modules.map((m) => `${m.name} lock=${m.version}`).join(", ")
  return `modules: ${list} (catálogo: pnpm platform module list)`
}

function formatStaleEntries(staleEntries) {
  if (staleEntries.length === 0) return undefined
  const list = staleEntries
    .map((e) => `${e.name} ${e.installed} -> ${e.available}`)
    .join(", ")
  return `entries: ${staleEntries.length} defasada(s) vs. o catálogo do seu kernel — ${list} (pnpm platform module update <nome>)`
}

function formatAdvisoryEntry(a) {
  if (typeof a.ageDays !== "number")
    return `${a.id} (${a.severity} ${a.module})`
  return `${a.id} (${a.severity} ${a.module}, ${a.ageDays}d${a.overdue ? " overdue" : ""})`
}

function formatAdvisories(advisories) {
  if (advisories.error) return `advisories: ilegíveis — ${advisories.error}`
  if (advisories.noLock)
    return "advisories: sem .platform-modules.lock — rode pnpm platform module adopt"
  if (advisories.pending.length === 0) return "advisories: nenhuma pendente"
  const list = advisories.pending.map(formatAdvisoryEntry).join(", ")
  return `advisories: ${advisories.pending.length} pendente(s) — ${list}`
}

function formatFeedSkipped(advisories) {
  if (!advisories.feedSkipped?.length) return undefined
  const list = advisories.feedSkipped
    .map((s) => `${s.file} (${s.reason})`)
    .join(", ")
  return `advisories: ${advisories.feedSkipped.length} arquivo(s) do feed remoto ignorado(s) — ${list}`
}

export async function statusCommand({
  options = {},
  cwd = process.cwd(),
  fetchTags,
  fetchFeed,
  now,
  resolve,
} = {}) {
  const status = collectStatus({
    cwd,
    offline: options.offline === true,
    fetchTags,
    fetchFeed,
    now,
    resolve,
  })

  if (options.json) {
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`)
    return EXIT_CODES.OK
  }

  const lines = []
  if (status.template.error && !status.template.source) {
    lines.push(`template: ${status.template.error}`)
  } else {
    lines.push(formatTemplateStatus(status.template.source, status.template))
    if (typeof status.template.latestPublishedDaysAgo === "number") {
      lines.push(
        `latest ${status.template.latest} published ${status.template.latestPublishedDaysAgo} days ago`
      )
    }
    if (status.template.commitWarning)
      lines.push(`template: ${status.template.commitWarning}`)
    if (status.template.feedError)
      lines.push(`template: feed não consultado — ${status.template.feedError}`)
    if (status.template.error)
      lines.push(`template: remoto não consultado — ${status.template.error}`)
    if (options.offline)
      lines.push("template: --offline, última versão não consultada")
  }
  lines.push(formatModules(status.modules))
  const staleLine = formatStaleEntries(status.staleEntries)
  if (staleLine) lines.push(staleLine)
  lines.push(formatAdvisories(status.advisories))
  const skippedLine = formatFeedSkipped(status.advisories)
  if (skippedLine) lines.push(skippedLine)

  process.stdout.write(`${lines.join("\n")}\n`)
  return EXIT_CODES.OK
}
