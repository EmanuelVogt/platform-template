import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.join(TESTS_DIR, "../../..")
const RELEASE_WORKFLOW_PATH = path.join(
  ROOT_DIR,
  ".github/workflows/template-release.yml"
)

function readWorkflow() {
  return parseYaml(readFileSync(RELEASE_WORKFLOW_PATH, "utf8"))
}

test("dispatch-only: template-release.yml dispara por workflow_dispatch com input sha opcional, nunca por push", () => {
  const doc = readWorkflow()
  assert.equal(doc.on.push, undefined)
  assert.equal(doc.on.workflow_dispatch.inputs.sha.required, false)
  assert.equal(doc.on.workflow_dispatch.inputs.version, undefined)
})

test("uma release por vez: concurrency release enfileira, nunca cancela", () => {
  const { concurrency } = readWorkflow()
  assert.equal(concurrency.group, "template-release")
  assert.equal(concurrency["cancel-in-progress"], false)
})

test("resolve exige o commit em main e lê a versão do changelog nesse commit", () => {
  const { jobs } = readWorkflow()
  const run = jobs.resolve.steps.map((step) => step.run ?? "").join("\n")
  assert.match(run, /git merge-base --is-ancestor "\$SHA" origin\/main/)
  assert.match(run, /docs\/dev\/template-changelog\.md/)
  assert.ok(jobs.resolve.outputs.sha && jobs.resolve.outputs.version)
})

test("todo job depois de resolve faz checkout do sha resolvido — o gate certifica o commit que vira tag", () => {
  const { jobs } = readWorkflow()
  for (const [name, job] of Object.entries(jobs)) {
    if (name === "resolve") continue
    const checkout = job.steps.find((step) =>
      String(step.uses ?? "").startsWith("actions/checkout@")
    )
    assert.equal(
      checkout?.with?.ref,
      "${{ needs.resolve.outputs.sha }}",
      `job ${name} não faz checkout do sha resolvido`
    )
  }
})

test("tag é cortada no sha resolvido e depende de todos os gates", () => {
  const { jobs } = readWorkflow()
  for (const gate of ["resolve", "verify", "catalog", "smoke", "coverage"]) {
    assert.ok(jobs.tag.needs.includes(gate), `tag não depende de ${gate}`)
  }
  const run = jobs.tag.steps.map((step) => step.run ?? "").join("\n")
  assert.match(run, /git tag -a "v\$VERSION" "\$SHA"/)
  const pushStep = jobs.tag.steps.find((step) =>
    /git push origin "v\$VERSION"/.test(step.run ?? "")
  )
  assert.equal(
    pushStep.env?.LEFTHOOK,
    "0",
    "o push da tag não pode rodar o pre-push do lefthook no runner"
  )
})

test("todo gate parte junto, logo depois de resolve — só a tag espera por todos", () => {
  const { jobs } = readWorkflow()
  for (const [name, job] of Object.entries(jobs)) {
    if (name === "resolve") continue
    if (name === "tag") {
      assert.deepEqual(
        [...job.needs].sort(),
        Object.keys(jobs)
          .filter((other) => other !== "tag")
          .sort()
      )
    } else assert.equal(job.needs, "resolve", name)
  }
})

test("tag é o único job com permissions.contents write", () => {
  const { jobs } = readWorkflow()
  const jobsWithWrite = Object.entries(jobs)
    .filter(([, job]) => job.permissions?.contents === "write")
    .map(([name]) => name)
  assert.deepEqual(jobsWithWrite, ["tag"])
})

function releaseStep() {
  const { jobs } = readWorkflow()
  return jobs.tag.steps.find(
    (step) => step.run && /gh release create/.test(step.run)
  )
}

test("o job tag publica o GitHub Release depois que a tag existe no remoto", () => {
  const { jobs } = readWorkflow()
  const runs = jobs.tag.steps.map((step) => step.run).filter(Boolean)
  const pushIndex = runs.findIndex((run) =>
    /git push origin "v\$VERSION"/.test(run)
  )
  const releaseIndex = runs.findIndex((run) => /gh release create/.test(run))
  assert.ok(pushIndex >= 0, "o step que empurra a tag sumiu")
  assert.ok(releaseIndex >= 0, "nenhum step cria o GitHub Release")
  assert.ok(
    pushIndex < releaseIndex,
    "o Release precisa vir depois da tag — senão --verify-tag falha por construção"
  )
})

test("as notas do Release saem da seção do changelog, não de texto solto no YAML", () => {
  const step = releaseStep()
  assert.match(step.run, /release-preflight\.mjs --notes "\$VERSION"/)
  assert.match(step.run, /--notes-file/)
})

// Sem --verify-tag, `gh release create` cria a tag que faltar: um segundo
// caminho de tagueamento ao lado do step anterior, que AD-034 fecha.
test("o Release nunca cria uma tag: --verify-tag", () => {
  assert.match(releaseStep().run, /--verify-tag/)
})

test("o step do Release recebe GH_TOKEN — sem ele o gh falha só em runtime", () => {
  const step = releaseStep()
  assert.ok(step.env?.GH_TOKEN, "GH_TOKEN não está no env do step")
})

test("verify roda o release-preflight (com a versão resolvida) antes de qualquer passo de gate", () => {
  const { jobs } = readWorkflow()
  const runs = jobs.verify.steps.map((step) => step.run).filter(Boolean)
  const preflightIndex = runs.findIndex((run) =>
    /release-preflight\.mjs "\$\{\{ needs\.resolve\.outputs\.version \}\}"/.test(
      run
    )
  )
  assert.ok(
    preflightIndex >= 0,
    "release-preflight.mjs não encontrado nos passos de verify, ou não usa needs.resolve.outputs.version"
  )
  const gatePatterns = [
    // GT10: `pnpm check` deu lugar a `pnpm turbo lint typecheck` — o mesmo
    // comando que o ci.yml roda, porque release-gate-parity.test.mjs compara o
    // texto e um alias equivalente não satisfaz a paridade.
    /^pnpm turbo lint typecheck$/,
    /^pnpm --filter api build:emit$/,
    /^pnpm turbo build --filter=web$/,
    /^pnpm contract:check$/,
    /^pnpm test$/,
    /^pnpm test:scripts$/,
    /^pnpm catalog:lint$/,
    /^pnpm catalog:typecheck$/,
    /^pnpm catalog:eslint$/,
  ]
  for (const pattern of gatePatterns) {
    const gateIndex = runs.findIndex((run) => pattern.test(run.trim()))
    assert.ok(gateIndex >= 0, `passo de gate ${pattern} não encontrado`)
    assert.ok(
      preflightIndex < gateIndex,
      `preflight deve rodar antes de ${pattern}`
    )
  }
})
