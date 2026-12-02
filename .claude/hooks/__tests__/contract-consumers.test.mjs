import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { runHook } from "./run-hook.mjs"

let dir
const CONTRACT = "apps/api/src/modules/x/api/contracts/x.contract.ts"
const put = (rel, content) => {
  mkdirSync(join(dir, rel, ".."), { recursive: true })
  writeFileSync(join(dir, rel), content)
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), "contract-consumers-"))
  mkdirSync(join(dir, "scripts"))
  cpSync(
    new URL("../../../scripts/contract-consumers.mjs", import.meta.url),
    join(dir, "scripts", "contract-consumers.mjs")
  )
  put(
    "openapi.json",
    JSON.stringify({
      paths: { "/things": { get: { operationId: "getThing" } } },
    })
  )
  put(
    "packages/api-client/generated/hooks/useGetThing.ts",
    "export const useGetThing = 1\n"
  )
  put(
    "apps/web-next/src/a.ts",
    'import { useGetThing } from "@platform/api-client"\nuseGetThing\n'
  )
  put(CONTRACT, "export const useGetThing = 2\n")
})
after(() => rmSync(dir, { recursive: true, force: true }))

const run = (file_path) =>
  runHook(
    "contract-consumers",
    { tool_input: { file_path } },
    { env: { CLAUDE_PROJECT_DIR: dir } }
  )

test("a contract edit lists the consumers as context and exits 0", () => {
  const { code, stdout, stderr } = run(join(dir, CONTRACT))
  assert.equal(code, 0)
  assert.equal(stderr, "")
  const context = JSON.parse(stdout).hookSpecificOutput.additionalContext
  assert.match(context, /apps\/web-next\/src\/a\.ts/)
})

test("any other file stays silent", () => {
  const { code, stdout } = run(join(dir, "apps/api/src/a.ts"))
  assert.equal(code, 0)
  assert.equal(stdout, "")
})
