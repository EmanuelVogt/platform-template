import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import {
  copyFiles,
  removeTemplateOnlyFiles,
  resolveLockFilePath,
  rollback as applyRollback,
  sha256File,
  writeEnv,
  writeLock as persistEntry,
  writeRegistry,
} from "../apply.mjs"
import {
  entryRootFor,
  findEntry,
  resolveInstallOrder,
} from "../catalog-graph.mjs"
import { resolveCatalog } from "../catalog-source.mjs"
import { childLayout, webRootFor } from "../child-layout.mjs"
import {
  entryTagName,
  entryTagRemote,
  entryTagRequired,
  entryTagSlug,
  readEntryTags,
} from "../entry-tags.mjs"
import { CONTRACT_ENV_DEFAULTS, withEnvDefaults } from "../env-defaults.mjs"
import { EXIT_CODES } from "../exit-codes.mjs"
import { readLock } from "../lock.mjs"
import { readManifest } from "../manifest.mjs"
import {
  MigrationFailureError,
  generateForModule,
  removeMigrations,
} from "../migrations.mjs"
import {
  AlreadyInstalledError,
  CyclicDependencyError,
  MissingDepsError,
  OutOfRangeDepsError,
  checkLock,
  planCopy,
  resolveDeps,
} from "../plan.mjs"

export function defaultRun(command, args, options) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options })
  return {
    status: result.status ?? 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  }
}

// A proveniência que o lock guardava era `version` mais o ref do KERNEL — e esse
// ref pode ser um branch, que anda. `catalog/<slug>@<version>` é o nome imóvel da
// árvore copiada. Três estados, e a diferença importa: a tag, `null` (perguntamos
// e não existe) e a chave ausente (não foi possível perguntar, ou o lock é
// anterior a esta checagem).
export function resolveEntryTag(entryTags, manifest) {
  if (entryTags === undefined) return undefined
  return (entryTags.get(entryTagSlug(manifest)) ?? []).includes(
    manifest.version
  )
    ? entryTagName(manifest)
    : null
}

export function reportEntryTags({
  plans,
  catalog,
  remote,
  entryTags,
  options,
}) {
  if (entryTags === undefined) {
    process.stderr.write(
      `não foi possível listar as tags de entrada em ${remote} — instalando sem verificar a proveniência\n`
    )
    return EXIT_CODES.OK
  }
  const untagged = plans.filter((plan) => plan.entryBase.entryTag === null)
  if (untagged.length === 0) return EXIT_CODES.OK

  const missing = untagged.map((plan) => entryTagName(plan.manifest)).join(", ")
  if (entryTagRequired(catalog) && !options["allow-untagged"]) {
    process.stderr.write(
      `tag de entrada ausente em ${remote}: ${missing} — o catálogo veio de uma release, ` +
        "e toda versão de entrada que uma release entrega tem tag (AD-040); " +
        "instalar assim gravaria no lock uma versão que não corresponde a nenhuma árvore publicada. " +
        "Use --allow-untagged para instalar mesmo assim\n"
    )
    return EXIT_CODES.ENTRY_TAG_MISSING
  }
  process.stderr.write(
    `sem tag de entrada para ${missing} em ${remote} — o catálogo não veio de uma release; o lock registra a ausência\n`
  )
  return EXIT_CODES.OK
}

function registryEntry(manifest) {
  return {
    name: manifest.name,
    apiModule: manifest.apiModule,
    schemaExports: manifest.schemaExports,
  }
}

export function buildRegistryEntries(
  catalogRoot,
  lockModules,
  known,
  excludeNames = new Set()
) {
  const entries = []
  for (const [moduleName, lockEntry] of Object.entries(lockModules ?? {})) {
    if (excludeNames.has(moduleName)) continue
    const manifest =
      known.get(moduleName) ??
      readManifest(
        path.join(
          entryRootFor(catalogRoot, moduleName, lockEntry.variant),
          "module.json"
        )
      )
    entries.push(registryEntry(manifest))
  }
  return entries
}

// A cadeia que `--with-deps` teria instalado junto com `name`, restrita ao que
// ainda está no lock — é o conjunto que um `--rollback --with-deps` desfaz.
function rollbackChain(catalogRoot, lock, name) {
  return resolveInstallOrder({ catalogRoot, requested: [name] })
    .map((entry) => entry.name)
    .filter((moduleName) => lock.modules?.[moduleName])
}

// Módulos que ficam instalados e dependem de algum alvo do revert: removê-lo deixaria o
// produto sem compilar.
function installedDependents(catalogRoot, lock, targets) {
  const removed = new Set(targets)
  const found = []
  for (const [moduleName, lockEntry] of Object.entries(lock.modules ?? {})) {
    if (removed.has(moduleName)) continue
    const { dependsOn = [] } = readManifest(
      path.join(
        entryRootFor(catalogRoot, moduleName, lockEntry.variant),
        "module.json"
      )
    )
    for (const dep of dependsOn) {
      if (removed.has(dep.name)) found.push(`${moduleName} -> ${dep.name}`)
    }
  }
  return found
}

// Um arquivo cujo hash atual diverge do gravado no lock foi editado depois da instalação —
// desfazer por cima perderia essa edição sem aviso, então o revert recusa em vez de arriscar.
function editedSinceInstall(cwd, lockEntry) {
  return (lockEntry.files ?? [])
    .filter((file) => {
      const filePath = resolveLockFilePath(cwd, file.path)
      return existsSync(filePath) && sha256File(filePath) !== file.sha256
    })
    .map((file) => file.path)
}

function runRollback({
  name,
  options,
  cwd,
  lockPath,
  envExamplePath,
  envPath,
  platformModulesPath,
  platformSchemaPath,
}) {
  const lock = readLock(lockPath)
  const entry = lock.modules?.[name]
  if (!entry) {
    process.stdout.write(`nada para reverter: ${name} não está no lock\n`)
    return EXIT_CODES.OK
  }

  let catalog
  try {
    catalog = resolveCatalog(options["catalog-ref"], {
      copierAnswersPath: childLayout(cwd).copierAnswersPath,
    })
  } catch (err) {
    process.stderr.write(
      `catálogo inacessível — revert abortado, registro preservado: ${err.message}\n`
    )
    return EXIT_CODES.CATALOG_UNREACHABLE
  }

  const targets = options["with-deps"]
    ? rollbackChain(catalog.root, lock, name)
    : [name]

  const dependents = installedDependents(catalog.root, lock, targets)
  if (dependents.length > 0) {
    process.stderr.write(
      `revert recusado — módulos instalados dependem do alvo: ${dependents.join(", ")}; ` +
        "reverta os dependentes primeiro\n"
    )
    return EXIT_CODES.MISSING_DEPS
  }

  const edited = targets.flatMap((moduleName) =>
    editedSinceInstall(cwd, lock.modules[moduleName]).map(
      (relPath) => `${moduleName}: ${relPath}`
    )
  )
  if (edited.length > 0) {
    process.stderr.write(
      `revert recusado — edição local desde a instalação em ${edited.join(", ")}; ` +
        "descarte com `git checkout -- <arquivo>` e tente de novo\n"
    )
    return EXIT_CODES.DESTINATION_EXISTS
  }

  const entries = buildRegistryEntries(
    catalog.root,
    lock.modules,
    new Map(),
    new Set(targets)
  )

  for (const moduleName of targets) {
    removeMigrations(cwd, lock.modules[moduleName].migrations ?? [])
    applyRollback({
      lockPath,
      name: moduleName,
      envExamplePath,
      envPath,
      registry: { entries, platformModulesPath, platformSchemaPath },
      childRoot: cwd,
    })
  }
  process.stdout.write(`${targets.join(", ")} revertido(s)\n`)
  return EXIT_CODES.OK
}

// Contrato regenerado e os testes de cada módulo tocado — o fim comum de `add` e `update`.
export function regenerateAndTest({ modules, options, cwd, run, hint }) {
  // Um worktree não tem o `apps/api/.env` ignorado pelo git, e o `add` só acrescenta ao
  // .env as vars do módulo: o contrato precisa de placeholders para o boot validar.
  const contractResult = withEnvDefaults(run, CONTRACT_ENV_DEFAULTS)(
    "pnpm",
    ["contract"],
    { cwd }
  )
  if (contractResult.status !== 0) {
    process.stderr.write(`contrato falhou — ${hint}\n`)
    return EXIT_CODES.TEST_FAILURE
  }
  if (options["skip-tests"]) return EXIT_CODES.OK

  for (const { name, files } of modules) {
    const testResult = run(
      "pnpm",
      ["vitest", "run", "--project", "api", `apps/api/src/modules/${name}`],
      { cwd }
    )
    if (testResult.status !== 0) {
      process.stderr.write(`testes falharam em ${name} — ${hint}\n`)
      return EXIT_CODES.TEST_FAILURE
    }

    const webRoot = webRootFor(name, options["web-root"])
    if (!files.some((file) => file.startsWith(path.join(cwd, webRoot))))
      continue
    const webResult = run(
      "pnpm",
      ["vitest", "run", "--project", "web", webRoot],
      { cwd }
    )
    if (webResult.status !== 0) {
      process.stderr.write(`testes web falharam em ${name} — ${hint}\n`)
      return EXIT_CODES.TEST_FAILURE
    }
  }
  return EXIT_CODES.OK
}

export async function addCommand({
  name,
  options,
  cwd = process.cwd(),
  run = defaultRun,
}) {
  const {
    lockPath,
    envExamplePath,
    envPath,
    platformModulesPath,
    platformSchemaPath,
    copierAnswersPath,
  } = childLayout(cwd)

  if (options.rollback) {
    return runRollback({
      name,
      options,
      cwd,
      lockPath,
      envExamplePath,
      envPath,
      platformModulesPath,
      platformSchemaPath,
    })
  }

  let catalog
  let manifest
  try {
    catalog = resolveCatalog(options["catalog-ref"], { copierAnswersPath })
    manifest = readManifest(
      path.join(
        entryRootFor(catalog.root, name, options.variant),
        "module.json"
      )
    )
  } catch (err) {
    process.stderr.write(
      `catálogo inacessível ou módulo ausente: ${err.message}\n`
    )
    return EXIT_CODES.CATALOG_UNREACHABLE
  }

  let lock = readLock(lockPath)
  try {
    checkLock(lock, name)
  } catch (err) {
    if (!(err instanceof AlreadyInstalledError)) throw err
    process.stderr.write(`${err.message}\n`)
    return EXIT_CODES.ALREADY_INSTALLED
  }

  let order
  try {
    ;({ order } = resolveDeps({
      catalogRoot: catalog.root,
      manifest,
      lock,
      withDeps: Boolean(options["with-deps"]),
    }))
  } catch (err) {
    if (err instanceof CyclicDependencyError) {
      process.stderr.write(`${err.message}\n`)
      return EXIT_CODES.MISSING_DEPS
    }
    if (err instanceof OutOfRangeDepsError) {
      process.stderr.write(
        `${err.message} — atualize-a antes com \`pnpm platform module update\`; \`--with-deps\` não sobrescreve o que já está instalado\n`
      )
      return EXIT_CODES.MISSING_DEPS
    }
    if (!(err instanceof MissingDepsError)) throw err
    const missing = err.missing
      .map((dep) => `${dep.name}@${dep.range}`)
      .join(", ")
    process.stderr.write(
      `dependências ausentes (use --with-deps): ${missing}\n`
    )
    return EXIT_CODES.MISSING_DEPS
  }

  const noWebReact = Boolean(options["no-web-react"])
  const known = new Map([[name, manifest]])
  // Uma consulta só, com `catalog/*`, reaproveitada por todo o plano: `--with-deps`
  // instala N entradas e não deve custar N idas à rede.
  const tagRemote = entryTagRemote(catalog)
  const entryTags = readEntryTags({ remote: tagRemote, cwd, exec: run })
  const plans = []
  for (const moduleName of order) {
    const isTarget = moduleName === name
    const entryRoot = isTarget
      ? entryRootFor(catalog.root, name, options.variant)
      : findEntry(catalog.root, moduleName).dir
    const moduleManifest = isTarget
      ? manifest
      : readManifest(path.join(entryRoot, "module.json"))
    if (!isTarget) known.set(moduleName, moduleManifest)

    const webRoot = webRootFor(moduleName, options["web-root"])
    let { files, conflicts } = planCopy(entryRoot, moduleManifest, {
      webRoot,
      targetRoot: cwd,
    })
    if (noWebReact) {
      const reactPrefix = path.join(cwd, webRoot, "react")
      files = files.filter((file) => !file.to.startsWith(reactPrefix))
      conflicts = conflicts.filter(
        (conflict) => !conflict.startsWith(reactPrefix)
      )
    }

    const entryTag = resolveEntryTag(entryTags, moduleManifest)
    plans.push({
      moduleName,
      manifest: moduleManifest,
      entryRoot,
      files,
      conflicts,
      entryBase: {
        version: moduleManifest.version,
        variant: moduleManifest.variant,
        installedAt: new Date().toISOString(),
        catalogRef: catalog.ref,
        ...(entryTag === undefined ? {} : { entryTag }),
        files: files.map((file) => file.to),
      },
    })
  }

  const entryTagCode = reportEntryTags({
    plans,
    catalog,
    remote: tagRemote,
    entryTags,
    options,
  })
  if (entryTagCode !== EXIT_CODES.OK) return entryTagCode

  const allConflicts = plans.flatMap((plan) => plan.conflicts)
  if (allConflicts.length > 0 && !options.force) {
    process.stderr.write(
      `arquivos já existem (use --force): ${allConflicts.join(", ")}\n`
    )
    return EXIT_CODES.DESTINATION_EXISTS
  }

  if (options["dry-run"]) {
    for (const plan of plans) {
      process.stdout.write(`módulo ${plan.moduleName}\n`)
      if (plan.entryBase.entryTag !== undefined) {
        process.stdout.write(
          `  tag de entrada: ${plan.entryBase.entryTag ?? "(nenhuma)"}\n`
        )
      }
      for (const file of plan.files)
        process.stdout.write(`  copiar ${file.from} -> ${file.to}\n`)
      for (const migration of plan.manifest.customMigrations ?? []) {
        process.stdout.write(`  migração customizada: ${migration}\n`)
      }
      for (const envVar of plan.manifest.env ?? [])
        process.stdout.write(`  env: ${envVar.name}\n`)
      if (plan.manifest.apiModule)
        process.stdout.write(`  registro: ${plan.manifest.apiModule.export}\n`)
    }
    return EXIT_CODES.OK
  }

  try {
    for (const plan of plans) {
      copyFiles(plan.files)
      writeEnv({
        envExamplePath,
        envPath,
        moduleName: plan.moduleName,
        envVars: plan.manifest.env,
      })
      lock = persistEntry({
        lockPath,
        lock,
        name: plan.moduleName,
        entry: { ...plan.entryBase, migrations: [] },
        childRoot: cwd,
      })
    }

    for (const removed of removeTemplateOnlyFiles(cwd)) {
      process.stdout.write(`removido (valia só para o template): ${removed}\n`)
    }

    const registryEntries = buildRegistryEntries(
      catalog.root,
      lock.modules,
      known,
      undefined
    )
    writeRegistry({
      entries: registryEntries,
      platformModulesPath,
      platformSchemaPath,
    })

    for (const plan of plans) {
      generateForModule(cwd, plan.manifest, {
        catalogEntryRoot: plan.entryRoot,
        run,
        record: (migrations) => {
          lock = persistEntry({
            lockPath,
            lock,
            name: plan.moduleName,
            entry: { ...plan.entryBase, migrations },
            childRoot: cwd,
          })
        },
      })
    }
  } catch (err) {
    if (!(err instanceof MigrationFailureError)) throw err
    process.stderr.write(`${err.message} — arquivos mantidos, use --rollback\n`)
    return EXIT_CODES.MIGRATION_FAILURE
  }

  const checked = regenerateAndTest({
    modules: plans.map((plan) => ({
      name: plan.moduleName,
      files: plan.files.map((file) => file.to),
    })),
    options,
    cwd,
    run,
    hint: "arquivos mantidos, use --rollback",
  })
  if (checked !== EXIT_CODES.OK) return checked

  process.stdout.write(`${name}@${manifest.version} instalado\n`)
  return EXIT_CODES.OK
}
