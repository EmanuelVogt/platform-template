import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".."
)

const dockerfiles = readdirSync(path.join(REPO_ROOT, "apps"), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .flatMap((entry) =>
    readdirSync(path.join(REPO_ROOT, "apps", entry.name))
      .filter((name) => name.startsWith("Dockerfile"))
      .map((name) => path.join("apps", entry.name, name))
  )

const codeOf = (rel) =>
  readFileSync(path.join(REPO_ROOT, rel), "utf8")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n")

test("every external base image is pinned by digest", () => {
  assert.ok(dockerfiles.length >= 3)
  for (const rel of dockerfiles) {
    const stages = new Set()
    for (const [, image, stage] of codeOf(rel).matchAll(
      /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/gim
    )) {
      if (!stages.has(image)) {
        assert.match(image, /@sha256:[0-9a-f]{64}$/, `${rel}: ${image}`)
      }
      if (stage) stages.add(stage)
    }
  }
})

test("the kernel api images carry no chromium or puppeteer", () => {
  for (const rel of dockerfiles.filter((file) =>
    file.startsWith("apps/api/")
  )) {
    assert.doesNotMatch(
      codeOf(rel),
      /chromium|puppeteer|fonts-liberation/i,
      rel
    )
  }
})

test("the api healthcheck leaves room for a long boot migration", () => {
  const [, seconds] =
    /^HEALTHCHECK .*--start-period=(\d+)s/m.exec(
      codeOf("apps/api/Dockerfile")
    ) ?? []
  assert.ok(Number(seconds) >= 600, `--start-period=${seconds}s`)
})
