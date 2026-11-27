import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"
import { after, before, describe, test } from "node:test"

import { listFiles } from "../../design/lib/hashes.mjs"
import { buildIndex } from "../../design/lib/manifest.mjs"
import {
  cleanup,
  copyFixture,
  read,
  runBuilder,
  scratch,
} from "./fixtures/design-app/harness.mjs"

describe("index, README and hashes on the fixture", () => {
  let cwd
  let build
  before(() => {
    cwd = scratch()
    build = runBuilder({ cwd, args: ["--title", "Kit"] })
  })
  after(() => cleanup(cwd))

  test("design-system.json is the full index (AC-20)", () => {
    assert.equal(build.status, 0, build.stderr)
    const index = JSON.parse(read(build.project, "design-system.json"))
    assert.equal(index.v, 3)
    assert.equal(index.layout, "files")
    assert.equal(index.title, "Kit")
    assert.equal(index.namespace, "Fx")
    assert.equal(index.editing, "code")
    assert.deepEqual(index.libraries, [
      {
        namespace: "Fx",
        file: "components/bundle.js",
        css: "components/bundle.css",
        types: "components/index.d.ts",
      },
    ])
    for (const key of ["sections", "groups", "assetGroups", "docs"]) {
      assert.deepEqual(index[key], [], key)
    }
    assert.deepEqual(index.blobs, {})
    assert.deepEqual(index.lastChange, { via: "design:build" })
    assert.ok(index.createdOnFiles.includes("components/bundle.js"))
    assert.ok(index.createdOnFiles.includes("UI/Button/preview.html"))
  })

  test("index.patch.json holds only builder-owned keys, equal to the full index (AC-20)", () => {
    const patch = JSON.parse(
      readFileSync(path.join(build.outRoot, "index.patch.json"), "utf8")
    )
    const full = JSON.parse(read(build.project, "design-system.json"))
    assert.deepEqual(Object.keys(patch).sort(), [
      "lastChange",
      "libraries",
      "namespace",
      "title",
    ])
    for (const [key, value] of Object.entries(patch)) {
      assert.deepEqual(full[key], value, key)
    }
  })

  test("tokens.css header uses --title (AC-07)", () => {
    assert.equal(
      read(build.project, "tokens.css").split("\n")[0],
      "/* Kit — generated from tokens.json */"
    )
  })

  test("README states namespace, load order and the edit-code rule (AC-07)", () => {
    const readme = read(build.project, "README.md")
    assert.match(readme, /window\.Fx/)
    const order = [
      "components/lib/react.production.js",
      "components/lib/react-dom.production.js",
      "components/bundle.css",
      "components/bundle.js",
    ].map((f) => readme.indexOf(f))
    assert.ok(order.every((i) => i >= 0))
    assert.deepEqual(
      [...order].sort((a, b) => a - b),
      order
    )
    assert.ok(readme.includes("Edit code, run `pnpm design:build`"))
  })

  test("hashes.json is the sha256 of every project file (AC-11)", () => {
    const hashes = JSON.parse(
      readFileSync(path.join(build.outRoot, "hashes.json"), "utf8")
    )
    assert.deepEqual(Object.keys(hashes), listFiles(build.project))
    for (const [rel, hash] of Object.entries(hashes)) {
      const expected = createHash("sha256")
        .update(readFileSync(path.join(build.project, rel)))
        .digest("hex")
      assert.equal(hash, expected, rel)
    }
    assert.ok("design-system.json" in hashes)
  })

  test("two runs on the same input give byte-identical hashes (AC-11)", () => {
    const other = scratch()
    try {
      const again = runBuilder({ cwd: other, args: ["--title", "Kit"] })
      assert.equal(again.status, 0, again.stderr)
      assert.equal(
        readFileSync(path.join(again.outRoot, "hashes.json"), "utf8"),
        readFileSync(path.join(build.outRoot, "hashes.json"), "utf8")
      )
    } finally {
      cleanup(other)
    }
  })
})

describe("README from the product", () => {
  test("--readme content follows the generated header (AC-07)", () => {
    const cwd = scratch()
    try {
      const custom = path.join(cwd, "product-readme.md")
      writeFileSync(custom, "Voice: plain and direct.\n")
      const build = runBuilder({ cwd, args: ["--readme", custom] })
      assert.equal(build.status, 0, build.stderr)
      const readme = read(build.project, "README.md")
      assert.ok(readme.includes("Edit code, run `pnpm design:build`"))
      assert.ok(readme.includes("Voice: plain and direct."))
    } finally {
      cleanup(cwd)
    }
  })
})

describe("app without component files (AC-12)", () => {
  test("tokens, README, Cover and index exist; libraries empty; no bundle; exit 0", () => {
    const cwd = scratch()
    try {
      const app = copyFixture(cwd)
      rmSync(path.join(app, "src/shared/ui"), { recursive: true })
      const build = runBuilder({ cwd, app })
      assert.equal(build.status, 0, build.stderr)
      for (const rel of [
        "tokens.json",
        "tokens.css",
        "README.md",
        "Cover/preview.html",
      ]) {
        assert.ok(existsSync(path.join(build.project, rel)), rel)
      }
      const index = JSON.parse(read(build.project, "design-system.json"))
      assert.deepEqual(index.libraries, [])
      assert.ok(!existsSync(path.join(build.project, "components")))
      assert.ok(!existsSync(path.join(build.project, "UI")))
    } finally {
      cleanup(cwd)
    }
  })

  test("component files that export nothing bundleable exit non-zero", () => {
    const cwd = scratch()
    try {
      const app = copyFixture(cwd)
      const ui = path.join(app, "src/shared/ui")
      rmSync(ui, { recursive: true })
      mkdirSync(ui)
      writeFileSync(
        path.join(ui, "only-types.tsx"),
        "export type Only = string\n"
      )
      const build = runBuilder({ cwd, app })
      assert.notEqual(build.status, 0)
      assert.match(build.stderr, /exports nothing/)
      assert.ok(!existsSync(build.outRoot), "nothing written")
    } finally {
      cleanup(cwd)
    }
  })
})

describe("buildIndex", () => {
  test("hasBundle false yields libraries [] (AC-12)", () => {
    const { full } = buildIndex({
      title: "T",
      namespace: "Fx",
      hasBundle: false,
      createdOnFiles: [],
    })
    assert.deepEqual(full.libraries, [])
  })
})
