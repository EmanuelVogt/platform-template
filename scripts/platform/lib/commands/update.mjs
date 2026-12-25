import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"
import semver from "semver"
import { sha256File, updateEnv, writeRegistry } from "../apply.mjs"
import { entryRootFor } from "../catalog-graph.mjs"
import { resolveCatalog, splitCatalogRef } from "../catalog-source.mjs"
import { childLayout, webRootFor } from "../child-layout.mjs"
import { entryTagName, entryTagRemote, readEntryTags } from "../entry-tags.mjs"
import { EXIT_CODES } from "../exit-codes.mjs"
import { readLock, writeLock } from "../lock.mjs"
import { readManifest } from "../manifest.mjs"
import { MigrationFailureError, generateForModule } from "../migrations.mjs"
import {
  CyclicDependencyError,
  MissingDepsError,
  OutOfRangeDepsError,
  planCopy,
  resolveDeps,
} from "../plan.mjs"
import {
  buildRegistryEntries,
  defaultRun,
  regenerateAndTest,
  reportEntryTags,
  resolveEntryTag,
} from "./add.mjs"

const CONFLICT_MARKER = /^(<{7}|>{7}) /m

class UpdateRefusedError extends Error {
  constructor(message, exitCode) {
    super(message)
    this.exitCode = exitCode
  }
}

const refuse = (message, exitCode) => {
  throw new UpdateRefusedError(message, exitCode)
}

const same = (a, b) => readFileSync(a).equals(readFileSync(b))

function sourcesByTarget(catalogRoot, { name, variant, webRoot, cwd }) {
  const entryRoot = entryRootFor(catalogRoot, name, variant)
  const manifest = readManifest(path.join(entryRoot, "module.json"))
  const { files } = planCopy(entryRoot, manifest, { webRoot, targetRoot: cwd })
  return {
    entryRoot,
    manifest,
    files: new Map(files.map(({ from, to }) => [to, from])),
  }
}

// O que fazer com cada arquivo, a partir de três versões: a instalada (base), a nova e a que está
// no produto. O que o produto não tocou é trocado sem perguntar; o que ele tocou passa por merge.
export function planUpdate({ base, next, installed }) {
  const actions = []
  for (const file of [...new Set([...base.keys(), ...next.keys()])].sort()) {
    const from = base.get(file)
    const to = next.get(file)
    const present = existsSync(file)
    if (from && to && same(from, to)) continue
    // Nunca foi instalado (ex.: `--no-web-react`) ou o produto o apagou.
    if (from && !present) {
      if (to)
        actions.push({ file, kind: installed.has(file) ? "deleted" : "absent" })
      continue
    }
    if (to && !present) actions.push({ file, kind: "add", to })
    else if (to && same(file, to)) continue
    else if (from && same(file, from))
      actions.push(
        to ? { file, kind: "replace", to } : { file, kind: "remove" }
      )
    else if (from && to) actions.push({ file, kind: "merge", from, to })
    else actions.push({ file, kind: to ? "occupied" : "orphan" })
  }
  return actions
}

// `git merge-file` sai com o número de conflitos; de 128 para cima é erro (ex.: binário).
function mergeFile({ file, from, to }, { cwd, run, version }) {
  const result = run(
    "git",
    [
      "merge-file",
      "-p",
      "-L",
      "produto",
      "-L",
      "instalada",
      "-L",
      version,
    ].concat(file, from, to),
    { cwd }
  )
  if (result.status < 0 || result.status >= 128 || result.stdout === "")
    return "manual"
  writeFileSync(file, result.stdout)
  return result.status === 0 ? "merged" : "conflict"
}

function applyActions(actions, context) {
  const outcome = { conflict: [], manual: [], merged: [], notes: [] }
  for (const action of actions) {
    const { file, kind, to } = action
    if (kind === "add" || kind === "replace") {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, readFileSync(to))
    } else if (kind === "remove") rmSync(file)
    else if (kind === "merge") outcome[mergeFile(action, context)].push(file)
    else if (kind === "occupied") outcome.manual.push(file)
    else if (kind !== "absent") outcome.notes.push({ file, kind })
  }
  return outcome
}

const LABELS = {
  add: "novo",
  replace: "atualizar",
  remove: "remover",
  merge: "merge com a edição do produto",
  occupied: "novo no catálogo, mas o produto já tem outro arquivo aqui",
  orphan: "saiu do catálogo; mantido porque o produto o editou",
  deleted: "apagado pelo produto; continua fora",
  absent: "não instalado neste produto; continua fora",
}

function resolveBase({ name, entry, catalog, options, layout }) {
  const tag =
    entry.entryTag ??
    entryTagName({ name, variant: entry.variant, version: entry.version })
  const { source } = splitCatalogRef(catalog.ref)
  if (!options["base-ref"] && catalog.kind !== "git")
    refuse(
      `a versão instalada (${tag}) só existe no histórico do template — use uma origem git em --catalog-ref, ou --base-ref <pasta catalog/ dessa versão>`,
      EXIT_CODES.CATALOG_UNREACHABLE
    )
  try {
    return resolveCatalog(options["base-ref"] ?? `${source}#${tag}`, {
      copierAnswersPath: layout.copierAnswersPath,
    })
  } catch (err) {
    return refuse(
      `não achei a versão instalada (${tag}): ${err.message}`,
      EXIT_CODES.CATALOG_UNREACHABLE
    )
  }
}

function checkDependencies({ catalog, manifest, lock, name }) {
  try {
    resolveDeps({ catalogRoot: catalog.root, manifest, lock })
  } catch (err) {
    if (
      err instanceof MissingDepsError ||
      err instanceof OutOfRangeDepsError ||
      err instanceof CyclicDependencyError
    )
      refuse(
        `${err.message} — resolva antes de atualizar ${name}`,
        EXIT_CODES.MISSING_DEPS
      )
    throw err
  }
  const broken = Object.entries(lock.modules)
    .filter(([other]) => other !== name)
    .flatMap(([other, entry]) => {
      const root = entryRootFor(catalog.root, other, entry.variant)
      const { dependsOn = [] } = readManifest(path.join(root, "module.json"))
      return dependsOn
        .filter(
          (dep) =>
            dep.name === name && !semver.satisfies(manifest.version, dep.range)
        )
        .map((dep) => `${other} pede ${name}@${dep.range}`)
    })
  if (broken.length > 0)
    refuse(
      `${name}@${manifest.version} quebraria: ${broken.join(", ")}`,
      EXIT_CODES.MISSING_DEPS
    )
}

// SQL já aplicado em algum banco não se reescreve: só os arquivos novos viram migration.
function splitCustomMigrations(base, next) {
  const sql = (entry, file) =>
    path.join(entry.entryRoot, "migrations/custom", file)
  const known = new Set(base.manifest.customMigrations ?? [])
  const shipped = next.manifest.customMigrations ?? []
  return {
    added: shipped.filter((file) => !known.has(file)),
    rewritten: shipped.filter(
      (file) => known.has(file) && !same(sql(base, file), sql(next, file))
    ),
  }
}

function advisoriesInRange(changelogPath, from, to) {
  if (!existsSync(changelogPath)) return []
  const ids = new Set()
  let inRange = false
  for (const line of readFileSync(changelogPath, "utf8").split("\n")) {
    const heading = /^## \[?v?(\d+\.\d+\.\d+)/.exec(line)?.[1]
    if (heading) inRange = semver.gt(heading, from) && semver.lte(heading, to)
    if (inRange)
      for (const [id] of line.matchAll(/ADV-\d{8}-\d{2}/g)) ids.add(id)
  }
  return [...ids].sort()
}

async function update({ name, options, cwd, run }) {
  const layout = childLayout(cwd)
  const show = (file) => path.relative(cwd, file)
  const say = (line) => process.stdout.write(`${line}\n`)

  const lock = readLock(layout.lockPath)
  const entry = lock.modules?.[name]
  if (!entry)
    refuse(
      `${name} não está no lock — instale com \`pnpm platform module add ${name}\``,
      EXIT_CODES.USAGE_ERROR
    )

  let catalog
  let next
  const place = {
    name,
    variant: entry.variant,
    webRoot: webRootFor(name, options["web-root"]),
    cwd,
  }
  try {
    catalog = resolveCatalog(options["catalog-ref"], {
      copierAnswersPath: layout.copierAnswersPath,
    })
    next = sourcesByTarget(catalog.root, place)
  } catch (err) {
    refuse(
      `catálogo inacessível ou módulo ausente: ${err.message}`,
      EXIT_CODES.CATALOG_UNREACHABLE
    )
  }
  const { manifest } = next
  if (semver.gte(entry.version, manifest.version)) {
    say(`${name}@${entry.version} já está na versão do catálogo`)
    return EXIT_CODES.OK
  }
  checkDependencies({ catalog, manifest, lock, name })

  const remote = entryTagRemote(catalog)
  const entryTags = readEntryTags({ remote, cwd, exec: run })
  const entryTag = resolveEntryTag(entryTags, manifest)
  const tagCode = reportEntryTags({
    plans: [{ manifest, entryBase: { entryTag } }],
    catalog,
    remote,
    entryTags,
    options,
  })
  if (tagCode !== EXIT_CODES.OK) return tagCode

  const base = sourcesByTarget(
    resolveBase({ name, entry, catalog, options, layout }).root,
    place
  )
  const installed = new Set(
    (entry.files ?? []).map((file) => path.resolve(cwd, file.path))
  )
  // `--no-web-react` na instalação vale também para o que a versão nova trouxer.
  const reactDir = path.join(cwd, place.webRoot, "react") + path.sep
  const inReact = (file) => file.startsWith(reactDir)
  if (
    [...base.files.keys()].some(inReact) &&
    ![...installed].some((file) => file.startsWith(path.resolve(reactDir)))
  )
    for (const side of [base, next])
      for (const file of [...side.files.keys()].filter(inReact))
        side.files.delete(file)

  const custom = splitCustomMigrations(base, next)

  if (options["dry-run"]) {
    say(`${name}: ${entry.version} -> ${manifest.version}`)
    for (const { file, kind } of planUpdate({
      base: base.files,
      next: next.files,
      installed,
    }))
      say(`  ${LABELS[kind]}: ${show(file)}`)
    for (const file of custom.added) say(`  migração nova: ${file}`)
    return EXIT_CODES.OK
  }

  if (options.continue) {
    const open = [...next.files.keys()].filter(
      (file) =>
        existsSync(file) && CONFLICT_MARKER.test(readFileSync(file, "utf8"))
    )
    if (open.length > 0)
      refuse(
        `ainda há conflito aberto em: ${open.map(show).join(", ")}`,
        EXIT_CODES.MERGE_CONFLICT
      )
  } else {
    const status = run("git", ["status", "--porcelain"], { cwd })
    if (status.status !== 0 || status.stdout.trim() !== "")
      refuse(
        "a árvore do git precisa estar limpa: sem isso não dá para separar a atualização do que já estava em andamento",
        EXIT_CODES.DESTINATION_EXISTS
      )
    const outcome = applyActions(
      planUpdate({ base: base.files, next: next.files, installed }),
      { cwd, run, version: `catálogo ${manifest.version}` }
    )
    for (const file of outcome.merged) say(`merge limpo: ${show(file)}`)
    for (const { file, kind } of outcome.notes)
      say(`${LABELS[kind]}: ${show(file)}`)
    const pending = [
      ...outcome.conflict.map((file) => `  conflito: ${show(file)}`),
      ...outcome.manual.map(
        (file) => `  compare à mão com ${next.files.get(file)}: ${show(file)}`
      ),
    ]
    if (pending.length > 0) {
      process.stderr.write(
        `${name}@${manifest.version}: ${pending.length} arquivo(s) precisam de decisão\n${pending.join("\n")}\n` +
          `resolva e rode \`pnpm platform module update ${name} --continue\` com as mesmas opções; o lock continua em ${entry.version}\n`
      )
      return EXIT_CODES.MERGE_CONFLICT
    }
  }

  updateEnv({
    envExamplePath: layout.envExamplePath,
    envPath: layout.envPath,
    moduleName: name,
    envVars: manifest.env,
  })
  writeRegistry({
    entries: buildRegistryEntries(
      catalog.root,
      lock.modules,
      new Map([[name, manifest]])
    ),
    platformModulesPath: layout.platformModulesPath,
    platformSchemaPath: layout.platformSchemaPath,
  })

  // O hash gravado é o do catálogo, não o do arquivo em disco: uma edição do produto continua
  // visível como edição, e `--rollback` segue recusando apagá-la.
  const kept = [...next.files].filter(([file]) => existsSync(file))
  const record = (migrations) =>
    writeLock(layout.lockPath, {
      ...lock,
      modules: {
        ...lock.modules,
        [name]: {
          ...entry,
          version: manifest.version,
          installedAt: new Date().toISOString(),
          catalogRef: catalog.ref,
          entryTag,
          files: kept.map(([file, from]) => ({
            path: show(file),
            sha256: sha256File(from),
          })),
          migrations: [...(entry.migrations ?? []), ...migrations],
        },
      },
    })
  try {
    generateForModule(
      cwd,
      { ...manifest, customMigrations: custom.added },
      {
        catalogEntryRoot: next.entryRoot,
        run,
        label: `v${manifest.version.replaceAll(".", "_")}`,
        record,
      }
    )
  } catch (err) {
    writeLock(layout.lockPath, lock)
    throw err
  }

  for (const file of custom.rewritten)
    say(
      `atenção: o catálogo mudou o SQL de ${file}, já aplicado aqui — confira se a mudança precisa de uma migration sua`
    )
  const advisories = advisoriesInRange(
    path.join(next.entryRoot, "CHANGELOG.md"),
    entry.version,
    manifest.version
  )
  if (advisories.length > 0)
    say(
      `advisories cobertos por esta versão (registre em docs/advisories/APPLIED.md): ${advisories.join(", ")}`
    )

  const checked = regenerateAndTest({
    modules: [{ name, files: kept.map(([file]) => file) }],
    options,
    cwd,
    run,
    hint: `${name}@${manifest.version} já está aplicado e no lock; corrija e rode o passo de novo`,
  })
  if (checked !== EXIT_CODES.OK) return checked

  say(`${name}: ${entry.version} -> ${manifest.version}`)
  return EXIT_CODES.OK
}

export async function updateCommand({
  name,
  options = {},
  cwd = process.cwd(),
  run = defaultRun,
}) {
  try {
    return await update({ name, options, cwd, run })
  } catch (err) {
    if (
      !(err instanceof UpdateRefusedError) &&
      !(err instanceof MigrationFailureError)
    )
      throw err
    process.stderr.write(`${err.message}\n`)
    if (err instanceof MigrationFailureError)
      process.stderr.write(
        "o lock não mudou: desfaça os arquivos desta atualização no git, corrija a causa e rode de novo\n"
      )
    return err.exitCode
  }
}
