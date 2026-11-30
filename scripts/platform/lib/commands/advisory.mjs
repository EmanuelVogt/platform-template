import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { loadAdvisories } from "../advisories.mjs"
import { EXIT_CODES } from "../exit-codes.mjs"

// `status` cru do processo, não coalescido: ENOENT/binário ausente chega como
// `null`, nunca virando 0 ("não afetado") por trás do chamador.
function defaultRun(command, args, options) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options })
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  }
}

// Aspas simples/duplas viram um único token sem as aspas — necessário para os `detect` que
// passam um padrão de regex a `rg` (ex.: `rg -l 'jest\.' <path>`).
function tokenizeDetectCommand(command) {
  const tokens = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match
  while ((match = pattern.exec(command)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3])
  }
  return tokens
}

// Um `detect` com `;` encadeia mais de um comando (ex.: duas sondas `rg` distintas) — só um
// shell de verdade entende isso; o caminho simples preserva `[command, args]` separados.
function runDetect(run, detect, cwd, env) {
  if (detect.includes(";")) {
    return run("sh", ["-c", detect], { cwd, env })
  }
  const [command, ...args] = tokenizeDetectCommand(detect)
  return run(command, args, { cwd, env })
}

const SHIM = fileURLToPath(
  new URL("../comment-aware-search.mjs", import.meta.url)
)

// `grep` e `rg` do `detect` passam a ignorar ocorrências só em comentário (TS/JS): um
// diretório temporário na frente do PATH carrega um wrapper de cada que chama o shim.
function commentAwareEnv() {
  const bin = mkdtempSync(path.join(tmpdir(), "detect-bin-"))
  for (const tool of ["grep", "rg"]) {
    const file = path.join(bin, tool)
    writeFileSync(
      file,
      `#!/bin/sh\nexec "${process.execPath}" "${SHIM}" ${tool} "$@"\n`
    )
    chmodSync(file, 0o755)
  }
  const realPath = process.env.PATH ?? ""
  return {
    bin,
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${realPath}`,
      DETECT_REAL_PATH: realPath,
    },
  }
}

export async function detectCommand({
  id,
  cwd = process.cwd(),
  run = defaultRun,
  advisoriesDir,
}) {
  const dir = advisoriesDir ?? path.join(cwd, "docs/advisories")
  const advisories = loadAdvisories(dir)
  const advisory = advisories.find((entry) => entry.id === id)
  if (!advisory) {
    process.stderr.write(`advisory não encontrado: ${id}\n`)
    return EXIT_CODES.ADVISORY_INVALID
  }

  const shim = commentAwareEnv()
  let result
  try {
    result = runDetect(run, advisory.detect, cwd, shim.env)
  } finally {
    rmSync(shim.bin, { recursive: true, force: true })
  }
  if (result.status === 1) {
    process.stdout.write(`${id}: afetado\n`)
    return 1
  }
  if (result.status === 0) {
    process.stdout.write(`${id}: não afetado\n`)
    return EXIT_CODES.OK
  }
  process.stderr.write(
    `${id}: detecção falhou (status ${result.status ?? "indisponível"}) — não é possível afirmar se o child está afetado\n`
  )
  return EXIT_CODES.ADVISORY_DETECT_FAILED
}
