import { existsSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"

// Caminho fixo onde uma entrada de catálogo instala o seed de dev/test. Fica sob
// `testing/` de propósito: o entrypoint de produção só varre
// `dist/modules/*/seeds/`, então um runner aqui nunca roda num container.
export const SEED_RUNNER_SEGMENTS = ["testing", "seeds", "run.ts"] as const

const ALLOWED_ENVS = new Set(["development", "test"])

export type SeedRunnerExec = (file: string) => number | null

export type RunSeedsOptions = {
  apiDir: string
  nodeEnv: string | undefined
  exec: SeedRunnerExec
  write: (line: string) => void
}

export function findSeedRunners(modulesDir: string): string[] {
  if (!existsSync(modulesDir)) return []
  return readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(modulesDir, entry.name, ...SEED_RUNNER_SEGMENTS))
    .filter((file) => existsSync(file))
    .sort()
}

export function runSeeds({
  apiDir,
  nodeEnv,
  exec,
  write,
}: RunSeedsOptions): number {
  const env = nodeEnv ?? "development"
  if (!ALLOWED_ENVS.has(env)) {
    write(
      `[seed] bloqueado em NODE_ENV=${env}: o seed de dev só roda em development/test\n`
    )
    return 1
  }

  const modulesDir = join(apiDir, "src", "modules")
  const runners = findSeedRunners(modulesDir)
  if (runners.length === 0) {
    write(
      `[seed] nenhum módulo instalado fornece seed de dev (procurado: src/modules/*/${SEED_RUNNER_SEGMENTS.join("/")}) — instale uma entrada que traga um com \`pnpm platform module add\`\n`
    )
    return 1
  }

  for (const runner of runners) {
    const rel = relative(apiDir, runner)
    write(`[seed] ${rel}\n`)
    const status = exec(runner)
    if (status !== 0) {
      write(`[seed] ${rel} falhou (status ${status ?? "n/a"})\n`)
      return 1
    }
  }
  write(`[seed] ${runners.length} seed(s) aplicado(s)\n`)
  return 0
}
