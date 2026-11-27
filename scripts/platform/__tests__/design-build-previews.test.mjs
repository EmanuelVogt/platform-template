import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { existsSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { after, before, describe, test } from "node:test"

import { detectReact19Apis } from "../../design/lib/react-compat.mjs"
import { loadTypescript } from "../../design/lib/entry.mjs"
import {
  cleanup,
  copyFixture,
  read,
  RESOLVE_FROM,
  runBuilder,
  scratch,
} from "./fixtures/design-app/harness.mjs"

const COMPONENTS = ["Badge", "Button", "Card", "Counter", "Snippet"]

async function openPreview(project, rel) {
  const req = createRequire(path.join(RESOLVE_FROM, "package.json"))
  const { JSDOM } = req("jsdom")
  const dom = await JSDOM.fromFile(path.join(project, rel), {
    runScripts: "dangerously",
    resources: "usable",
  })
  await new Promise((resolve) => dom.window.addEventListener("load", resolve))
  for (let i = 0; i < 50; i += 1) {
    if (
      dom.window.document.querySelector("#stories section > div")?.innerHTML
    ) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return dom.window.document
}

describe("previews and Cover", () => {
  let cwd
  let build
  before(() => {
    cwd = scratch()
    build = runBuilder({ cwd })
  })
  after(() => cleanup(cwd))

  test("one preview.html per UI/<Comp> stories file (AC-07)", () => {
    assert.equal(build.status, 0, build.stderr)
    assert.deepEqual(
      readdirSync(path.join(build.project, "UI")).sort(),
      COMPONENTS
    )
    for (const name of COMPONENTS) {
      assert.ok(
        existsSync(path.join(build.project, `UI/${name}/preview.html`)),
        name
      )
    }
  })

  test("line 1 of every preview is its @dsCard (AC-07)", () => {
    for (const name of [...COMPONENTS.map((c) => `UI/${c}`), "Cover"]) {
      const first = read(build.project, `${name}/preview.html`).split("\n")[0]
      const match = /^<!-- @dsCard (\{.*\}) -->$/.exec(first)
      assert.ok(match, first)
      assert.equal(JSON.parse(match[1]).title, name)
    }
  })

  test("Cover is a bare static folder: one file, no scripts (AC-07)", () => {
    assert.deepEqual(readdirSync(path.join(build.project, "Cover")), [
      "preview.html",
    ])
    const html = read(build.project, "Cover/preview.html")
    assert.ok(!html.includes("<script"))
    assert.ok(html.includes("window.Fx"))
  })

  test("preview renders every story from its args and bundle (AC-07)", async () => {
    const doc = await openPreview(build.project, "UI/Button/preview.html")
    const buttons = [...doc.querySelectorAll("button.btn")].map(
      (b) => b.textContent
    )
    assert.deepEqual(buttons, ["Save", "Cancel"])
    assert.equal(doc.querySelector(".btn-ghost")?.textContent, "Cancel")
  })

  test("a story render() is used for compound components (AC-07)", async () => {
    const doc = await openPreview(build.project, "UI/Card/preview.html")
    assert.equal(
      doc.querySelector("section.card h3.card-title")?.textContent,
      "Plan"
    )
    assert.match(
      doc.querySelector("section.card")?.textContent ?? "",
      /Compound content/
    )
  })

  test("storybook/test is stubbed, not shipped (AC-07)", () => {
    const html = read(build.project, "UI/Button/preview.html")
    assert.ok(!html.includes("storybook/test"))
  })
})

describe("React 19 API warning (AC-10)", () => {
  const ts = loadTypescript(RESOLVE_FROM)
  const detect = (code) => detectReact19Apis(ts, "x.tsx", code)

  for (const api of [
    "use",
    "useActionState",
    "useOptimistic",
    "useEffectEvent",
    "Activity",
  ]) {
    test(`names ${api} imported from react`, () => {
      assert.deepEqual(detect(`import { ${api} } from "react"\n`), [api])
    })
  }

  test("names useFormStatus imported from react-dom", () => {
    assert.deepEqual(detect('import { useFormStatus } from "react-dom"\n'), [
      "useFormStatus",
    ])
  })

  test("names namespace access such as React.use", () => {
    assert.deepEqual(detect('import * as React from "react"\nReact.use(p)\n'), [
      "use",
    ])
  })

  test("useState and an identifier named user do not warn", () => {
    assert.deepEqual(
      detect(
        'import { useState } from "react"\nconst user = useState(0)\nfunction use2() {}\n'
      ),
      []
    )
  })

  test("the builder warns on stderr and still exits 0", () => {
    const cwd = scratch()
    try {
      const app = copyFixture(cwd)
      writeFileSync(
        path.join(app, "src/shared/ui/modern.tsx"),
        'import { use, useOptimistic } from "react"\n\nexport function Modern() {\n  void use\n  void useOptimistic\n  return <i />\n}\n'
      )
      const result = runBuilder({ cwd, app })
      assert.equal(result.status, 0, result.stderr)
      assert.match(result.stderr, /modern\.tsx uses use,/)
      assert.match(result.stderr, /modern\.tsx uses useOptimistic,/)
    } finally {
      cleanup(cwd)
    }
  })
})
