import { spawnSync } from "node:child_process"

import { runSeeds } from "./seed-runners"

// `pnpm --filter api db:seed`: o kernel não conhece as entradas de catálogo, então
// descobre os runners de dev pelo caminho fixo em vez de importá-los (RULE C).
// Cada runner é um script autônomo (`void main()`), daí um processo por runner —
// o status de saída dele é a única resposta confiável de sucesso.
process.exitCode = runSeeds({
  apiDir: process.cwd(),
  nodeEnv: process.env.NODE_ENV,
  exec: (file) =>
    spawnSync(process.execPath, ["-r", "ts-node/register", file], {
      stdio: "inherit",
    }).status,
  write: (line) => process.stderr.write(line),
})
