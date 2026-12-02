import { join } from "node:path"

import { loadDotenvForDev } from "../shared/config/load-dotenv"
import { dedicatedConfig } from "../shared/infra/database/connection-config"
import { createPool } from "../shared/infra/database/drizzle.provider"

import { runMigrations } from "./run-migrations"

// Pasta gerada pelo drizzle-kit (drizzle.config.ts `out`). Resolvida pelo cwd =
// apps/api — vale tanto em dev (dir do package) quanto no container (WORKDIR).
const MIGRATIONS_FOLDER = join(process.cwd(), "drizzle", "migrations")

// Migrator programático via drizzle-orm (prod dep) — NÃO usa drizzle-kit, que é
// devDependency e não existe na imagem de runtime. Roda no deploy antes do app.
async function main(): Promise<void> {
  loadDotenvForDev()
  const pool = createPool()
  try {
    await runMigrations(pool, MIGRATIONS_FOLDER, dedicatedConfig("migrate"))
    console.info("[migrate] migrations aplicadas")
  } finally {
    await pool.end()
  }
}

void main().catch((err: unknown) => {
  console.error(
    `[migrate] falhou: ${err instanceof Error ? err.message : String(err)}`
  )
  process.exitCode = 1
})
