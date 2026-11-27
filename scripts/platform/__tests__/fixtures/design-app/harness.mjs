import { spawnSync } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(HERE, "../../../../..")
export const FIXTURE = HERE
export const RESOLVE_FROM = path.join(REPO_ROOT, "apps/web-vite")
const BUILDER = path.join(REPO_ROOT, "scripts/design/build-ds.mjs")

// Copy of the fixture app in a scratch dir, for tests that mutate it.
export function copyFixture(root) {
  const app = path.join(root, "app")
  cpSync(FIXTURE, app, {
    recursive: true,
    filter: (src) => path.basename(src) !== "harness.mjs",
  })
  return app
}

export function scratch() {
  return mkdtempSync(path.join(tmpdir(), "ds-test-"))
}

export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true })
}

// Runs the builder CLI in a scratch cwd, so `.design-system/` lands there.
export function runBuilder({ cwd, app = FIXTURE, args = [], env }) {
  const result = spawnSync(
    process.execPath,
    [
      BUILDER,
      "--app",
      app,
      "--resolve-from",
      RESOLVE_FROM,
      "--namespace",
      "Fx",
      ...args,
    ],
    { cwd, encoding: "utf8", env: { ...process.env, ...env } }
  )
  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout,
    project: path.join(cwd, ".design-system/project"),
    outRoot: path.join(cwd, ".design-system"),
  }
}

export function read(project, rel) {
  return readFileSync(path.join(project, rel), "utf8")
}

// jsdom with the app's React, loaded the way a preview page loads it.
export function loadBundle(project) {
  const req = createRequire(path.join(RESOLVE_FROM, "package.json"))
  const { JSDOM } = req("jsdom")
  const dom = new JSDOM("<div id=root></div>", { runScripts: "outside-only" })
  for (const file of [
    "components/lib/react.production.js",
    "components/lib/react-dom.production.js",
    "components/bundle.js",
  ]) {
    dom.window.eval(read(project, file))
  }
  return dom.window
}
