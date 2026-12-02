import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const ADD_SOURCE_PATH = path.join(TESTS_DIR, "../lib/commands/add.mjs")

test("passo api-tests do add.mjs roda o pacote de cada entrada instalada via vitest --project api", () => {
  const addSource = readFileSync(ADD_SOURCE_PATH, "utf8")
  const match = addSource.match(
    /\[\s*"vitest",\s*"run",\s*"--project",\s*"api",\s*`apps\/api\/src\/modules\/\$\{plan\.moduleName\}`,?\s*\]/
  )
  assert.ok(
    match,
    "esperava encontrar pnpm vitest run --project api apps/api/src/modules/<plan.moduleName> em add.mjs"
  )
})

test("passo web-tests do add.mjs roda vitest --project web no webRoot de cada módulo instalado", () => {
  const addSource = readFileSync(ADD_SOURCE_PATH, "utf8")
  const match = addSource.match(
    /\[\s*"vitest",\s*"run",\s*"--project",\s*"web",\s*planWebRoot,?\s*\]/
  )
  assert.ok(
    match,
    "esperava encontrar pnpm vitest run --project web <planWebRoot> em add.mjs"
  )
})
