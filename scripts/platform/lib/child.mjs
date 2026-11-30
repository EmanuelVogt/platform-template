import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const DEFAULT_ANSWERS = {
  project_name: "Demo",
  github_org: "acme",
  root_domain: "demo.test",
}

export {
  CHILD_ENV_DEFAULTS,
  CONTRACT_ENV_DEFAULTS,
  withEnvDefaults,
} from "./env-defaults.mjs"

export function renderChild({
  repoRoot,
  targetDir,
  answers = DEFAULT_ANSWERS,
  webStack = "vite",
  run,
}) {
  const dataArgs = Object.entries({ ...answers, web_stack: webStack }).flatMap(
    ([key, value]) => ["--data", `${key}=${value}`]
  )
  return run("copier", [
    "copy",
    "--trust",
    "--defaults",
    "--vcs-ref",
    "HEAD",
    ...dataArgs,
    repoRoot,
    targetDir,
  ])
}

export function installChild({ cwd, run }) {
  return run("pnpm", ["install"], { cwd })
}

export function createScratchDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix))
}

export function childCleanup({ childDir, owns = true, keep = false, log }) {
  return () => {
    if (!owns) return
    if (keep) {
      log?.(`--keep: diretório do child mantido em ${childDir}`)
      return
    }
    rmSync(childDir, { recursive: true, force: true })
  }
}

export function onInterrupt(getCleanup) {
  process.on("SIGINT", () => {
    getCleanup()?.()
    process.exit(130)
  })
}

export function runGates(run, { cwd }) {
  for (const step of ["check", "test", "test:db"]) {
    const result = run("pnpm", [step], { cwd })
    if (result.timedOut || result.status !== 0)
      return { ok: false, step: `pnpm ${step}`, result }
  }
  return { ok: true }
}
