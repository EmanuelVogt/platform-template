import { EXIT_CODES } from "./lib/exit-codes.mjs"
import { isMain } from "./lib/is-main.mjs"
import { addCommand } from "./lib/commands/add.mjs"
import { adoptCommand } from "./lib/commands/adopt.mjs"
import { detectCommand } from "./lib/commands/advisory.mjs"
import { feedbackCommand } from "./lib/commands/feedback.mjs"
import { listCommand } from "./lib/commands/list.mjs"
import {
  RELEASE_USAGE,
  releaseAbortCommand,
  releaseCommand,
  releaseStatusCommand,
  unknownReleaseFlags,
} from "./lib/commands/release.mjs"
import { statusCommand } from "./lib/commands/status.mjs"
import { templateMigrateCommand } from "./lib/commands/template-migrate.mjs"

const commands = new Map()

export function registerCommand(name, handler) {
  commands.set(name, handler)
}

export function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  const positionals = []

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (!arg.startsWith("--")) {
      positionals.push(arg)
      continue
    }
    const key = arg.slice(2)
    const next = rest[i + 1]
    if (next !== undefined && !next.startsWith("--")) {
      options[key] = next
      i++
    } else {
      options[key] = true
    }
  }

  return { command, positionals, options }
}

function updateCommand(name) {
  process.stdout.write(
    `module update ainda não é automatizado — use a skill \`port-module-update\` para portar ${name} manualmente (o port é tarefa de agente por design); a rotina completa de atualização do produto é a skill \`template-update\`.\n`
  )
  return EXIT_CODES.OK
}

registerCommand("module", async ({ positionals, options, deps }) => {
  const [sub, name] = positionals
  switch (sub) {
    case "add":
      return addCommand({ name, options, ...deps })
    case "adopt":
      return adoptCommand({ name, options, ...deps })
    case "list":
      return listCommand({ options, ...deps })
    case "update":
      return updateCommand(name)
    default:
      process.stderr.write(
        `subcomando desconhecido: module ${sub ?? "(nenhum)"}\n`
      )
      return EXIT_CODES.USAGE_ERROR
  }
})

registerCommand("status", async ({ options, deps }) =>
  statusCommand({ options, ...deps })
)

registerCommand("release", async ({ positionals, options, deps }) => {
  const unknown = unknownReleaseFlags(options)
  if (unknown.length > 0) {
    process.stderr.write(
      `flag desconhecida: release --${unknown[0]}\n${RELEASE_USAGE}\n`
    )
    return EXIT_CODES.USAGE_ERROR
  }
  if ("help" in options) {
    process.stdout.write(`${RELEASE_USAGE}\n`)
    return EXIT_CODES.OK
  }
  // `parseArgs` consome o token seguinte como valor da flag, então em
  // `release --push 2.3.0` a versão chega em `options.push`, não nos posicionais.
  const flagVersion = ["push", "status", "abort"]
    .map((flag) => options[flag])
    .find((value) => typeof value === "string")
  if ("status" in options) {
    return releaseStatusCommand({ ...deps })
  }
  if ("abort" in options) {
    return releaseAbortCommand({ force: "force" in options, ...deps })
  }
  return releaseCommand({
    version: positionals[0] ?? flagVersion,
    push: options.push !== undefined,
    ...deps,
  })
})

registerCommand("feedback", async ({ positionals, options, deps }) =>
  feedbackCommand({ draftPath: positionals[0], options, ...deps })
)

registerCommand("advisory", async ({ positionals, deps }) => {
  const [sub, id] = positionals
  if (sub === "detect") {
    return detectCommand({ id, ...deps })
  }
  process.stderr.write(
    `subcomando desconhecido: advisory ${sub ?? "(nenhum)"}\n`
  )
  return EXIT_CODES.USAGE_ERROR
})

registerCommand("template", async ({ positionals, options, deps }) => {
  const [sub] = positionals
  if (sub === "migrate") {
    return templateMigrateCommand({ options, ...deps })
  }
  process.stderr.write(
    `subcomando desconhecido: template ${sub ?? "(nenhum)"}\n`
  )
  return EXIT_CODES.USAGE_ERROR
})

export const USAGE = `uso: pnpm platform <comando> [args]

comandos:
  module add <nome> [--variant <v>] [--with-deps] [--dry-run]
                                    instala uma entrada do catálogo
  module adopt <nome>               registra no lock uma entrada já presente
  module list                       lista as entradas instaladas e disponíveis
  module update <nome>              aponta a skill port-module-update
  status [--offline] [--json]       versão do template e das entradas, advisories pendentes
  advisory detect <id>              roda o detector de um advisory
  feedback <rascunho.md> [--submit] valida e envia um relato de defeito ao upstream
  template migrate [--target <v>]   passos de migração entre versões do template
  release <versão> [--push]         corta uma release (só no repositório do template)

  --help, -h                        mostra esta ajuda
`

const HELP_TOKENS = new Set(["--help", "-h", "help"])

export async function run(argv, deps = {}) {
  if (argv.length === 0 || HELP_TOKENS.has(argv[0])) {
    process.stdout.write(USAGE)
    return EXIT_CODES.OK
  }
  const { command, positionals, options } = parseArgs(argv)
  const handler = commands.get(command)
  if (!handler) {
    process.stderr.write(`comando desconhecido: ${command ?? "(nenhum)"}\n`)
    return EXIT_CODES.USAGE_ERROR
  }
  return handler({ positionals, options, deps })
}

if (isMain(import.meta.url, process.argv[1])) {
  const exitCode = await run(process.argv.slice(2))
  process.exit(exitCode ?? EXIT_CODES.OK)
}
