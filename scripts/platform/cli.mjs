import { EXIT_CODES } from "./lib/exit-codes.mjs"
import { isMain } from "./lib/is-main.mjs"
import { addCommand } from "./lib/commands/add.mjs"
import { adoptCommand } from "./lib/commands/adopt.mjs"
import { detectCommand } from "./lib/commands/advisory.mjs"
import { feedbackCommand } from "./lib/commands/feedback.mjs"
import { listCommand } from "./lib/commands/list.mjs"
import {
  RELEASE_USAGE,
  releaseCommand,
  unknownReleaseFlags,
} from "./lib/commands/release.mjs"
import { statusCommand } from "./lib/commands/status.mjs"
import { templateMigrateCommand } from "./lib/commands/template-migrate.mjs"

const commands = new Map()

export function registerCommand(name, handler) {
  commands.set(name, handler)
}

// Never consume the next token: `module add --with-deps tag` keeps `tag` positional.
// `--submit` stays out on purpose — `feedback --submit <draft>` reads its value.
const BOOLEAN_FLAGS = new Set([
  "with-deps",
  "dry-run",
  "force",
  "skip-tests",
  "rollback",
  "no-web-react",
  "allow-untagged",
  "offline",
  "json",
  "push",
])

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
    if (
      !BOOLEAN_FLAGS.has(key) &&
      next !== undefined &&
      !next.startsWith("--")
    ) {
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
  if (["add", "adopt", "update"].includes(sub) && !name) {
    process.stderr.write(
      `module ${sub} exige <nome>\nuso: pnpm platform module ${sub} <nome>\n`
    )
    return EXIT_CODES.USAGE_ERROR
  }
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
  // A versão é sempre a última seção do changelog: um argumento solto seria
  // ignorado em silêncio, então é recusado.
  const stray = [...positionals, options.push].find(
    (value) => typeof value === "string"
  )
  if (stray !== undefined) {
    process.stderr.write(
      `release não recebe versão ("${stray}"): ela vem da última seção do changelog\n${RELEASE_USAGE}\n`
    )
    return EXIT_CODES.USAGE_ERROR
  }
  return releaseCommand({ push: "push" in options, ...deps })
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
  release [--push]                  dispara a release da última seção do changelog (só no template)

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
