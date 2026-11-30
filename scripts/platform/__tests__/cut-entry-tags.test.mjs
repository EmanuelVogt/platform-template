import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { parse as parseYaml } from "yaml"
import { cutEntryTags } from "../cut-entry-tags.mjs"

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
}

function writeEntry(root, dir, manifest) {
  mkdirSync(path.join(root, "catalog", dir), { recursive: true })
  writeFileSync(
    path.join(root, "catalog", dir, "module.json"),
    JSON.stringify(manifest)
  )
}

function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), "cut-entry-tags-"))
  git(root, "init", "-q", "-b", "main")
  git(root, "config", "user.name", "t")
  git(root, "config", "user.email", "t@example.com")
  writeEntry(root, "audit", { name: "audit", version: "1.2.0" })
  writeEntry(root, "identity/single-tenant", {
    name: "identity",
    variant: "single-tenant",
    version: "3.0.0",
  })
  git(root, "add", "-A")
  git(root, "commit", "-q", "-m", "init")
  return root
}

const entryTags = (root) =>
  git(root, "tag", "--list", "catalog/*").split("\n").filter(Boolean).sort()

test("cria a tag leve de cada entrada, com variant no slug, no sha dado", () => {
  const root = makeRepo()
  try {
    const sha = git(root, "rev-parse", "HEAD")
    const { created } = cutEntryTags({ repoRoot: root, sha })
    const expected = [
      "catalog/audit@1.2.0",
      "catalog/identity-single-tenant@3.0.0",
    ]
    assert.deepEqual(created.sort(), expected)
    assert.deepEqual(entryTags(root), expected)
    for (const tag of expected) {
      assert.equal(git(root, "cat-file", "-t", tag), "commit")
      assert.equal(git(root, "rev-parse", `${tag}^{commit}`), sha)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("git describe --tags devolve a tag vX.Y.Z do release, não a tag de entrada no mesmo commit", () => {
  const root = makeRepo()
  try {
    const sha = git(root, "rev-parse", "HEAD")
    git(root, "tag", "-a", "v1.0.0", sha, "-m", "v1.0.0")
    cutEntryTags({ repoRoot: root, sha })
    assert.equal(git(root, "describe", "--tags", sha), "v1.0.0")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("idempotente: segunda execução não cria nada e não move tags existentes", () => {
  const root = makeRepo()
  try {
    const sha = git(root, "rev-parse", "HEAD")
    cutEntryTags({ repoRoot: root, sha })
    const before = git(root, "rev-parse", "catalog/audit@1.2.0")
    const second = cutEntryTags({ repoRoot: root, sha })
    assert.deepEqual(second.created, [])
    assert.equal(second.skipped.length, 2)
    assert.equal(git(root, "rev-parse", "catalog/audit@1.2.0"), before)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("só corta a tag que falta quando uma versão nova entra; a antiga fica onde estava", () => {
  const root = makeRepo()
  try {
    const first = git(root, "rev-parse", "HEAD")
    cutEntryTags({ repoRoot: root, sha: first })
    writeEntry(root, "audit", { name: "audit", version: "1.3.0" })
    git(root, "commit", "-q", "-am", "bump audit")
    const second = git(root, "rev-parse", "HEAD")
    const { created } = cutEntryTags({ repoRoot: root, sha: second })
    assert.deepEqual(created, ["catalog/audit@1.3.0"])
    assert.equal(git(root, "rev-parse", "catalog/audit@1.2.0^{commit}"), first)
    assert.equal(git(root, "rev-parse", "catalog/audit@1.3.0^{commit}"), second)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("--push publica só as tags criadas no remoto", () => {
  const root = makeRepo()
  const remote = mkdtempSync(path.join(tmpdir(), "cut-entry-tags-remote-"))
  try {
    git(remote, "init", "-q", "--bare")
    git(root, "remote", "add", "origin", remote)
    const sha = git(root, "rev-parse", "HEAD")
    cutEntryTags({ repoRoot: root, sha, push: true })
    const remoteTags = git(remote, "tag", "--list", "catalog/*")
      .split("\n")
      .sort()
    assert.deepEqual(remoteTags, [
      "catalog/audit@1.2.0",
      "catalog/identity-single-tenant@3.0.0",
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(remote, { recursive: true, force: true })
  }
})

test("template-release.yml corta as tags de entrada depois da tag do kernel, no mesmo sha", () => {
  const workflow = parseYaml(
    readFileSync(
      path.join(
        import.meta.dirname,
        "../../../.github/workflows/template-release.yml"
      ),
      "utf8"
    )
  )
  const steps = workflow.jobs.tag.steps
  const kernelIndex = steps.findIndex((step) =>
    /git push origin "v\$VERSION"/.test(step.run ?? "")
  )
  const entryIndex = steps.findIndex((step) =>
    /cut-entry-tags\.mjs --sha "\$SHA" --push/.test(step.run ?? "")
  )
  assert.ok(kernelIndex >= 0 && entryIndex > kernelIndex)
  assert.equal(steps[entryIndex].env.SHA, "${{ needs.resolve.outputs.sha }}")
})
