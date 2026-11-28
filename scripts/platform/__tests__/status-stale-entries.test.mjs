import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { collectStatus, statusCommand } from "../lib/commands/status.mjs"

// Produto com lock + catálogo local (template/catalog) — `resolveCatalog` lê o
// catálogo exatamente como `module list` lê.
function makeProduct({ lock, catalog }) {
  const root = mkdtempSync(path.join(tmpdir(), "status-stale-"))
  const template = path.join(root, "template")
  const product = path.join(root, "product")
  mkdirSync(product, { recursive: true })
  for (const [dir, manifest] of Object.entries(catalog)) {
    mkdirSync(path.join(template, "catalog", dir), { recursive: true })
    writeFileSync(
      path.join(template, "catalog", dir, "module.json"),
      JSON.stringify(manifest)
    )
  }
  writeFileSync(
    path.join(product, ".copier-answers.yml"),
    `_src_path: ${template}\n_commit: v4.0.0\n`
  )
  writeFileSync(
    path.join(product, ".platform-modules.lock"),
    JSON.stringify({ modules: lock })
  )
  return { root, product }
}

const collect = (cwd, extra = {}) =>
  collectStatus({ cwd, fetchTags: () => ["v4.0.0"], ...extra })

async function printed(cwd) {
  const chunks = []
  const original = process.stdout.write
  process.stdout.write = (chunk) => {
    chunks.push(String(chunk))
    return true
  }
  try {
    await statusCommand({ cwd, options: {}, fetchTags: () => ["v4.0.0"] })
  } finally {
    process.stdout.write = original
  }
  return chunks.join("")
}

test("lista a entrada cujo lock está abaixo do catálogo e nomeia port-module-update", async () => {
  const { root, product } = makeProduct({
    lock: {
      audit: { version: "1.0.0" },
      identity: { version: "1.0.0", variant: "single-tenant" },
    },
    catalog: {
      audit: { name: "audit", version: "1.1.0" },
      "identity/single-tenant": { name: "identity", version: "2.0.0" },
    },
  })
  try {
    assert.deepEqual(collect(product).staleEntries, [
      { name: "audit", installed: "1.0.0", available: "1.1.0" },
      {
        name: "identity/single-tenant",
        installed: "1.0.0",
        available: "2.0.0",
      },
    ])
    const out = await printed(product)
    const line = out.split("\n").find((l) => l.startsWith("entries:"))
    assert.match(line, /audit 1\.0\.0 -> 1\.1\.0/)
    assert.match(line, /port-module-update/)
    assert.match(line, /identity\/single-tenant 1\.0\.0 -> 2\.0\.0/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("nenhuma entrada atrás: sem linha entries:", async () => {
  const { root, product } = makeProduct({
    lock: { audit: { version: "1.1.0" } },
    catalog: { audit: { name: "audit", version: "1.1.0" } },
  })
  try {
    assert.deepEqual(collect(product).staleEntries, [])
    assert.doesNotMatch(await printed(product), /^entries:/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("catálogo inacessível ou --offline: nenhuma entrada defasada, sem erro", () => {
  const { root, product } = makeProduct({
    lock: { audit: { version: "1.0.0" } },
    catalog: { audit: { name: "audit", version: "1.1.0" } },
  })
  try {
    const unreachable = () => {
      throw new Error("sem rede")
    }
    assert.deepEqual(
      collect(product, { resolve: unreachable }).staleEntries,
      []
    )
    assert.deepEqual(collect(product, { offline: true }).staleEntries, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
