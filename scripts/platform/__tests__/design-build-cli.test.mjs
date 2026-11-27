import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"

import { parseArgs } from "../../design/lib/cli.mjs"

function workspace() {
  const root = mkdtempSync(path.join(tmpdir(), "design-cli-"))
  const app = path.join(root, "apps/web-vite")
  mkdirSync(path.join(app, "src/app"), { recursive: true })
  writeFileSync(path.join(app, "package.json"), '{"name":"web"}')
  writeFileSync(path.join(app, "src/app/styles.css"), ":root{}")
  return root
}

test("a leftover apps/web with no package.json is not taken as the app (D-06)", () => {
  const root = workspace()
  try {
    mkdirSync(path.join(root, "apps/web/node_modules"), { recursive: true })
    mkdirSync(path.join(root, "apps/web/.turbo"), { recursive: true })
    assert.equal(parseArgs([], root).app, path.join(root, "apps/web-vite"))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("apps/web with a package.json wins over apps/web-vite (D-06)", () => {
  const root = workspace()
  try {
    const web = path.join(root, "apps/web")
    mkdirSync(path.join(web, "src/app"), { recursive: true })
    writeFileSync(path.join(web, "package.json"), '{"name":"web"}')
    writeFileSync(path.join(web, "src/app/styles.css"), ":root{}")
    assert.equal(parseArgs([], root).app, web)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
