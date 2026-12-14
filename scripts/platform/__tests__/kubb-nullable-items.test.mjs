import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(TESTS_DIR, "../../..")
const API_CLIENT_DIR = path.join(ROOT_DIR, "packages/api-client")
const KUBB_BIN = path.join(API_CLIENT_DIR, "node_modules/.bin/kubb")
const FIXTURE = path.join(
  TESTS_DIR,
  "fixtures/kubb-nullable-items/openapi.json"
)

function generateFromFixture(workDir) {
  const configPath = path.join(workDir, "kubb.config.ts")
  writeFileSync(
    configPath,
    `import repoConfig from ${JSON.stringify(path.join(API_CLIENT_DIR, "kubb.config.ts"))}

export default {
  ...repoConfig,
  root: ${JSON.stringify(workDir)},
  input: { path: ${JSON.stringify(FIXTURE)} },
  output: { ...repoConfig.output, path: "./generated" },
}
`
  )
  const result = spawnSync(KUBB_BIN, ["generate", "--config", configPath], {
    cwd: workDir,
    encoding: "utf8",
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  const read = (file) =>
    readFileSync(path.join(workDir, "generated", file), "utf8")
  return {
    model: read("models/SeriesDto.ts"),
    zod: read("zod/seriesDtoSchema.ts"),
  }
}

test("kubb.config.ts gera item nullable de array como (T | null)[] no model TS, em paridade com o zod", (t) => {
  const workDir = mkdtempSync(path.join(tmpdir(), "kubb-nullable-items-"))
  t.after(() => rmSync(workDir, { recursive: true, force: true }))

  const { model, zod } = generateFromFixture(workDir)

  for (const line of [
    "values: (string | null)[];",
    "items: (ItemDto | null)[];",
    "nested: ((number | null)[] | null)[];",
    "tags: string[];",
  ]) {
    assert.ok(model.includes(line), `model sem \`${line}\`:\n${model}`)
  }
  for (const line of [
    '"values": z.array(z.string().nullable())',
    '"items": z.array(z.lazy(() => itemDtoSchema).nullable())',
    '"nested": z.array(z.array(z.number().nullable()).nullable())',
    '"tags": z.array(z.string())',
  ]) {
    assert.ok(zod.includes(line), `zod sem \`${line}\`:\n${zod}`)
  }
})
