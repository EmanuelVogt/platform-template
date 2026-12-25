import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"
import {
  catalogScope,
  changedFiles,
  readEntries,
} from "../ci-catalog-scope.mjs"

const ROOT_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const entries = readEntries(path.join(ROOT_DIR, "catalog"))
const ALL = entries.map(({ name }) => name).sort()
const scope = (...files) => catalogScope({ files, entries })

test("entrada sem dependente: só ela", () => {
  assert.deepEqual(scope("catalog/tag/api/tag.module.ts"), ["tag"])
})

test("entrada da qual outras dependem: ela e os dependentes, transitivos", () => {
  assert.deepEqual(
    scope("catalog/identity/single-tenant/api/x.ts"),
    ALL.filter((name) => name !== "notification")
  )
  assert.deepEqual(scope("catalog/notification/api/x.ts"), ALL)
})

test("prosa e harness não mudam o que catalog:check verifica", () => {
  assert.deepEqual(
    scope(
      "docs/dev/template-changelog.md",
      "README.md.jinja",
      "catalog/tag/README.md",
      ".agents/skills/x/scripts/y.sh",
      ".claude/hooks/z.mjs"
    ),
    []
  )
})

test("kernel, ferramenta, workflow ou caminho desconhecido: todas", () => {
  for (const file of [
    "apps/api/src/main.ts",
    "packages/api-client/src/client.ts",
    "scripts/platform/catalog-check.mjs",
    ".github/workflows/template-ci.yml",
    "copier.yml",
    "pnpm-lock.yaml",
    "catalog/schema/module.schema.json",
    "caminho-novo.txt",
  ]) {
    assert.deepEqual(scope("catalog/tag/api/x.ts", file), ALL, file)
  }
})

test("base que não resolve vira todas, nunca nenhuma", () => {
  for (const base of ["", undefined, "0".repeat(40)]) {
    assert.equal(changedFiles(base, { cwd: ROOT_DIR }), undefined)
  }
  assert.deepEqual(catalogScope({ files: undefined, entries }), ALL)
})

const { jobs } = parseYaml(
  readFileSync(path.join(ROOT_DIR, ".github/workflows/template-ci.yml"), "utf8")
)

test("template-ci.yml: as matrizes caras cedem só a um release em andamento; gates roda sempre", () => {
  assert.equal(jobs.gates.if, undefined)
  assert.equal(jobs.gates.needs, undefined)
  for (const name of ["catalog", "catalog-all"]) {
    assert.equal(
      jobs[name].if,
      "needs.scope.outputs.released != 'true' && needs.scope.outputs.entries != '[]'"
    )
  }
  assert.equal(jobs.smoke.if, "needs.scope.outputs.released != 'true'")
})

test("released: true só com versão sem tag e release em andamento no mesmo commit", () => {
  const { run } = jobs.scope.steps.find((step) => step.id === "released")
  const dir = mkdtempSync(path.join(tmpdir(), "ci-released-"))
  const output = path.join(dir, "output")
  const stub = (name, body) => {
    writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`)
    chmodSync(path.join(dir, name), 0o755)
  }
  const released = ({ tagged, gh }) => {
    writeFileSync(output, "")
    stub("git", tagged ? "exit 0" : "exit 1")
    stub("gh", gh)
    stub("sleep", "exit 0")
    execFileSync("bash", ["-eo", "pipefail", "-c", run], {
      cwd: ROOT_DIR,
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_SHA: "abc",
        GITHUB_OUTPUT: output,
      },
      stdio: "ignore",
    })
    return readFileSync(output, "utf8").trim()
  }
  try {
    assert.equal(released({ tagged: false, gh: "echo 1" }), "released=true")
    assert.equal(released({ tagged: true, gh: "echo 1" }), "")
    assert.equal(released({ tagged: false, gh: "echo 0" }), "")
    assert.equal(released({ tagged: false, gh: "exit 1" }), "")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
