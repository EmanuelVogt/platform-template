import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Piso por arquivo sobre o `coverage/coverage-summary.json` que o `test:coverage`
// já emite (reporter `json-summary`). O gate agregado de `vitest.coverage.mts`
// deixa um arquivo a 0% passar enquanto a média fica em 90; este fecha esse
// buraco sem tocar nos thresholds por glob (o `perFile` do Vitest vale para
// todos os conjuntos de uma vez, inclusive o agregado, então não serve).
//
// A allowlist é um catraca: cada entrada fixa o que o arquivo cobre hoje, com o
// motivo. Cobrir mais é sempre permitido — suba o piso da entrada junto — e
// quando o arquivo passa do piso padrão a entrada sai. Casamento por sufixo do
// caminho, porque o web é `apps/web` no filho e `apps/web-vite` no template.

export const DEFAULT_FLOOR = {
  statements: 80,
  branches: 70,
  functions: 80,
  lines: 80,
}

export const ALLOWLIST = [
  {
    file: "apps/api/src/main.ts",
    reason: "o ramo `require.main === module` só existe no processo real",
    floor: { statements: 95, branches: 50, functions: 100, lines: 95 },
  },
  {
    file: "apps/api/src/db/run-migrations.ts",
    reason:
      "os dois catch de limpeza só rodam se a conexão do lock cair no meio",
    floor: { statements: 89, branches: 100, functions: 71, lines: 94 },
  },
  {
    file: "apps/api/src/bootstrap.product.ts",
    reason:
      "seam de produto que nasce como no-op; nenhum teste do kernel o chama",
    floor: { statements: 100, branches: 100, functions: 0, lines: 100 },
  },
  {
    file: "apps/api/src/shared/kernel/use-case/use-case.decorator.ts",
    reason: "decorator aplicado em runtime só por módulos de produto",
    floor: { statements: 0, branches: 100, functions: 0, lines: 0 },
  },
  {
    file: "apps/api/src/shared/kernel/audit-trail/audit-trail-purger.port.ts",
    reason: "porta (token + tipo); sem lógica própria para exercitar",
    floor: { statements: 0, branches: 100, functions: 100, lines: 0 },
  },
  {
    file: "apps/api/src/shared/kernel/profile-image/profile-image-store.port.ts",
    reason: "porta (token + tipo); sem lógica própria para exercitar",
    floor: { statements: 0, branches: 100, functions: 100, lines: 0 },
  },
  {
    file: "apps/api/src/shared/kernel/idempotency/idempotency.cleanup.ts",
    reason: "job de limpeza agendado; falta teste do próprio job",
    floor: { statements: 50, branches: 100, functions: 50, lines: 50 },
  },
  {
    file: "apps/api/src/shared/infra/redis/redis.module.ts",
    reason: "ramo de teardown do cliente não é exercido",
    floor: { statements: 85, branches: 100, functions: 75, lines: 85 },
  },
  {
    file: "apps/api/src/shared/infra/database/dedicated-client.factory.ts",
    reason: "ramos de falha de conexão dedicada sem teste",
    floor: { statements: 95, branches: 60, functions: 100, lines: 95 },
  },
  {
    file: "apps/api/src/shared/infra/storage/storage.module.ts",
    reason: "ramo de provider alternativo (storage desligado) sem teste",
    floor: { statements: 100, branches: 50, functions: 100, lines: 100 },
  },
  {
    file: "apps/api/src/shared/kernel/scheduling/advisory-lock.ts",
    reason: "ramo de lock já ocupado só se prova com dois clientes",
    floor: { statements: 100, branches: 50, functions: 100, lines: 100 },
  },
  {
    file: "apps/web-vite/src/app/router/product-routes.tsx",
    reason:
      "seam de produto que nasce como lista vazia; nada no template o exercita",
    floor: { statements: 0, branches: 100, functions: 100, lines: 0 },
  },
  {
    file: "apps/web-vite/src/shared/config/env.ts",
    reason:
      "lê import.meta.env no import; o ramo sem window (SSR) não existe no jsdom",
    floor: { statements: 100, branches: 50, functions: 100, lines: 100 },
  },
  {
    file: "src/app/router/router.tsx",
    reason: "casca do router; as rotas são exercidas pelos testes de página",
    floor: { statements: 70, branches: 100, functions: 80, lines: 66 },
  },
]

const METRICS = ["statements", "branches", "functions", "lines"]

/**
 * @param {Record<string, Record<string, { pct: number | string }>>} summary
 * @returns {string[]} one message per file under its floor
 */
export function checkPerFile(summary, { root, allowlist = ALLOWLIST } = {}) {
  const failures = []
  for (const [absolute, data] of Object.entries(summary)) {
    if (absolute === "total") continue
    const relative = root ? path.relative(root, absolute) : absolute
    const entry = allowlist.find((candidate) =>
      relative.endsWith(candidate.file)
    )
    const floor = entry?.floor ?? DEFAULT_FLOOR
    for (const metric of METRICS) {
      const pct = Number(data[metric]?.pct)
      // `pct` is "Unknown" when a file has no statements/branches of that kind.
      if (Number.isNaN(pct)) continue
      if (pct < floor[metric]) {
        failures.push(
          `${relative}: ${metric} ${pct}% is under the per-file floor of ${floor[metric]}%` +
            (entry ? ` (allowlisted: ${entry.reason})` : "")
        )
      }
    }
  }
  return failures
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
  const summaryPath = path.join(root, "coverage", "coverage-summary.json")
  if (!existsSync(summaryPath)) {
    console.error(`${summaryPath} not found — run \`pnpm test:coverage\` first`)
    process.exit(1)
  }
  const failures = checkPerFile(JSON.parse(readFileSync(summaryPath, "utf8")), {
    root,
  })
  for (const failure of failures) console.error(`ERROR: ${failure}`)
  if (failures.length > 0) process.exit(1)
  console.info("per-file coverage floors hold")
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
