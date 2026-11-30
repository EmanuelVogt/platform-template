import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { EXIT_CODES } from "../lib/exit-codes.mjs"
import { run } from "../cli.mjs"
import {
  releaseCommand,
  unknownReleaseFlags,
} from "../lib/commands/release.mjs"

const CHANGELOG =
  "# Changelog\n\n## v3.1.0\n\nNova.\n\n## v3.0.0\n\nAnterior.\n"
const HEAD_SHA = "aaaaaaa000000000000000000000000000000000"

// `catalog/` distingue o template de um produto gerado.
function fixtureDir({ template = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "release-command-"))
  mkdirSync(path.join(root, "docs/dev"), { recursive: true })
  writeFileSync(path.join(root, "docs/dev/template-changelog.md"), CHANGELOG)
  if (template) mkdirSync(path.join(root, "catalog"))
  return root
}

function fakeExec({
  branch = "main",
  statusOutput = "",
  fetchStatus = 0,
  onOrigin = true,
  pushStatus = 0,
  ghStatus = 0,
} = {}) {
  const calls = []
  const exec = (command, args) => {
    calls.push([command, ...args].join(" "))
    if (command === "gh") return { status: ghStatus, stdout: "", stderr: "" }
    const [sub] = args
    if (sub === "rev-parse") {
      return {
        status: 0,
        stdout: args[1] === "HEAD" ? `${HEAD_SHA}\n` : `${branch}\n`,
      }
    }
    if (sub === "status") return { status: 0, stdout: statusOutput }
    if (sub === "fetch") return { status: fetchStatus, stdout: "", stderr: "" }
    if (sub === "merge-base") return { status: onOrigin ? 0 : 1, stdout: "" }
    if (sub === "push") return { status: pushStatus, stdout: "", stderr: "" }
    throw new Error(`git ${args.join(" ")} não esperado`)
  }
  return { exec, calls }
}

async function release({
  dir = fixtureDir(),
  push = false,
  preflightExit = EXIT_CODES.OK,
  ...execOptions
} = {}) {
  const { exec, calls } = fakeExec(execOptions)
  const lines = []
  const preflightVersions = []
  const code = await releaseCommand({
    push,
    cwd: dir,
    exec,
    log: (line) => lines.push(line),
    runPreflight: async ({ version }) => {
      preflightVersions.push(version)
      return preflightExit
    },
  })
  rmSync(dir, { recursive: true, force: true })
  return { code, calls, log: lines.join("\n"), preflightVersions }
}

const DISPATCH = `gh workflow run template-release.yml --ref main -f sha=${HEAD_SHA}`

test("release: dispara o template-release.yml para o HEAD com a versão do changelog", async () => {
  const { code, calls, log, preflightVersions } = await release()
  assert.equal(code, EXIT_CODES.OK)
  assert.deepEqual(preflightVersions, ["3.1.0"])
  assert.ok(calls.includes(DISPATCH), calls.join("\n"))
  assert.ok(!calls.some((call) => call.startsWith("git push")))
  assert.match(log, /v3\.1\.0 disparada para aaaaaaa/)
})

test("release: recusa num produto, fora de main e com árvore suja, sem tocar a rede", async () => {
  for (const options of [
    { dir: fixtureDir({ template: false }) },
    { branch: "feat/x" },
    { statusOutput: " M a.txt" },
  ]) {
    const { code, calls } = await release(options)
    assert.equal(code, EXIT_CODES.USAGE_ERROR)
    assert.ok(!calls.some((call) => /^git (fetch|push)|^gh /.test(call)))
  }
})

test("release: fetch falho é DISPATCH_FAILED e nada é disparado", async () => {
  const { code, calls } = await release({ fetchStatus: 1 })
  assert.equal(code, EXIT_CODES.DISPATCH_FAILED)
  assert.ok(!calls.includes(DISPATCH))
})

test("release: preflight vermelho devolve o código dele e não dispara", async () => {
  const { code, calls } = await release({
    preflightExit: EXIT_CODES.ALREADY_INSTALLED,
  })
  assert.equal(code, EXIT_CODES.ALREADY_INSTALLED)
  assert.ok(!calls.includes(DISPATCH))
})

test("release: HEAD fora da origin sem --push recusa e aponta o push", async () => {
  const { code, calls, log } = await release({ onOrigin: false })
  assert.equal(code, EXIT_CODES.USAGE_ERROR)
  assert.match(log, /--push/)
  assert.ok(!calls.some((call) => /^git push|^gh /.test(call)))
})

test("release --push: empurra main antes de disparar", async () => {
  const { code, calls } = await release({ onOrigin: false, push: true })
  assert.equal(code, EXIT_CODES.OK)
  const pushAt = calls.indexOf("git push origin main")
  assert.ok(pushAt !== -1)
  assert.ok(calls.indexOf(DISPATCH) > pushAt)
})

test("release --push: push falho é DISPATCH_FAILED e nada é disparado", async () => {
  const { code, calls } = await release({
    onOrigin: false,
    push: true,
    pushStatus: 1,
  })
  assert.equal(code, EXIT_CODES.DISPATCH_FAILED)
  assert.ok(!calls.includes(DISPATCH))
})

test("release: gh falho é DISPATCH_FAILED", async () => {
  const { code } = await release({ ghStatus: 1 })
  assert.equal(code, EXIT_CODES.DISPATCH_FAILED)
})

test("unknownReleaseFlags: só --push e --help existem", () => {
  assert.deepEqual(unknownReleaseFlags({ push: true, help: true }), [])
  assert.deepEqual(unknownReleaseFlags({ status: true, abort: true }), [
    "status",
    "abort",
  ])
})

test("cli release: recusa versão solta e flag desconhecida antes de qualquer git", async () => {
  const calls = []
  const exec = (...args) => {
    calls.push(args)
    return { status: 0, stdout: "", stderr: "" }
  }
  const originalWrite = process.stderr.write
  process.stderr.write = () => true
  try {
    assert.equal(
      await run(["release", "3.1.0"], { exec }),
      EXIT_CODES.USAGE_ERROR
    )
    assert.equal(
      await run(["release", "--push", "3.1.0"], { exec }),
      EXIT_CODES.USAGE_ERROR
    )
    assert.equal(
      await run(["release", "--status"], { exec }),
      EXIT_CODES.USAGE_ERROR
    )
  } finally {
    process.stderr.write = originalWrite
  }
  assert.equal(calls.length, 0)
})
