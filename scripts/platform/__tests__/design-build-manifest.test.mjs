import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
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
  FIXTURE,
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

  test("design-system.json is the full index in the type's shape (AC-20)", () => {
    assert.equal(build.status, 0, build.stderr)
    const index = JSON.parse(read(build.project, "design-system.json"))
    assert.deepEqual(Object.keys(index), [
      "v",
      "layout",
      "editing",
      "createdOnFiles",
      "title",
      "namespace",
      "libraries",
      "sections",
      "groups",
      "assetGroups",
      "blobs",
      "docs",
      "lastChange",
    ])
    assert.equal(index.v, 3)
    assert.equal(index.layout, "files")
    assert.equal(index.title, "Kit")
    assert.equal(index.namespace, "Fx")
    assert.equal(index.editing, "code")
    assert.deepEqual(index.createdOnFiles, { v: 1, at: index.lastChange.at })
    assert.deepEqual(
      index.libraries.map(({ name, global, file }) => ({ name, global, file })),
      [
        {
          name: "react",
          global: "React",
          file: "components/lib/react.production.js",
        },
        {
          name: "react-dom",
          global: "ReactDOM",
          file: "components/lib/react-dom.production.js",
        },
      ]
    )
    for (const lib of index.libraries) assert.match(lib.version, /^19\./)
    assert.deepEqual(index.sections, {})
    assert.deepEqual(index.assetGroups, {})
    assert.deepEqual(index.groups, [])
    assert.deepEqual(index.blobs, {})
    assert.deepEqual(index.docs, { sections: [] })
    assert.deepEqual(Object.keys(index.lastChange), ["by", "at", "via", "note"])
    assert.equal(index.lastChange.via, "design:build")
    assert.match(index.lastChange.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  })

  test("timestamps come from SOURCE_DATE_EPOCH, else the HEAD commit (AC-20)", () => {
    const other = scratch()
    try {
      const pinned = runBuilder({
        cwd: other,
        args: ["--title", "Kit"],
        env: { SOURCE_DATE_EPOCH: "1700000000" },
      })
      assert.equal(pinned.status, 0, pinned.stderr)
      const index = JSON.parse(read(pinned.project, "design-system.json"))
      assert.equal(index.lastChange.at, "2023-11-14T22:13:20Z")
      assert.equal(index.createdOnFiles.at, "2023-11-14T22:13:20Z")
    } finally {
      cleanup(other)
    }
    const head = execFileSync("git", ["log", "-1", "--format=%cI"], {
      cwd: FIXTURE,
      encoding: "utf8",
    }).trim()
    const live = JSON.parse(read(build.project, "design-system.json"))
    assert.equal(
      Date.parse(live.lastChange.at),
      Date.parse(head),
      "HEAD commit time"
    )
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
        "components/Cover/preview.html",
      ]) {
        assert.ok(existsSync(path.join(build.project, rel)), rel)
      }
      const index = JSON.parse(read(build.project, "design-system.json"))
      assert.deepEqual(index.libraries, [])
      assert.ok(!existsSync(path.join(build.project, "components/bundle.js")))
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
  test("no bundle yields libraries [] (AC-12)", () => {
    const { full } = buildIndex({
      title: "T",
      namespace: "Fx",
      libraries: [],
      at: "2026-01-01T00:00:00Z",
    })
    assert.deepEqual(full.libraries, [])
  })
})
