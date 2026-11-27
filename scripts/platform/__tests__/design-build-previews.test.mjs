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

// The frame that shows a preview preloads the libraries and bundle.js, then
// runs the preview's own inline scripts; this does the same in jsdom.
async function openPreview(project, rel) {
  const req = createRequire(path.join(RESOLVE_FROM, "package.json"))
  const { JSDOM } = req("jsdom")
  const dom = new JSDOM(read(project, rel), { runScripts: "outside-only" })
  for (const file of [
    "components/lib/react.production.js",
    "components/lib/react-dom.production.js",
    "components/bundle.js",
  ]) {
    dom.window.eval(read(project, file))
  }
  for (const script of dom.window.document.querySelectorAll("script")) {
    assert.equal(script.getAttribute("src"), null, "preview links no script")
    dom.window.eval(script.textContent)
  }
  // React mounts each story root asynchronously: wait for all of them.
  for (let i = 0; i < 250; i += 1) {
    const mounts = [
      ...dom.window.document.querySelectorAll("#stories section > div"),
    ]
    if (mounts.length > 0 && mounts.every((m) => m.innerHTML)) break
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

  test("one components/<Comp>/preview.html and README.md per UI/<Comp> stories file (AC-07)", () => {
    assert.equal(build.status, 0, build.stderr)
    assert.ok(!existsSync(path.join(build.project, "UI")))
    for (const name of COMPONENTS) {
      assert.deepEqual(
        readdirSync(path.join(build.project, `components/${name}`)).sort(),
        ["README.md", "preview.html"],
        name
      )
    }
  })

  test('line 1 of every preview is @dsCard with group="X" height=N attributes (AC-07)', () => {
    for (const name of COMPONENTS) {
      const first = read(
        build.project,
        `components/${name}/preview.html`
      ).split("\n")[0]
      assert.equal(first, '<!-- @dsCard group="UI" height=120 -->', name)
    }
    assert.equal(
      read(build.project, "components/Cover/preview.html").split("\n")[0],
      "<!-- @dsCard height=288 -->"
    )
  })

  test("component README starts with a one-sentence summary naming window.<Ns>.<Comp> (AC-07)", () => {
    const readme = read(build.project, "components/Button/README.md")
    assert.match(
      readme,
      /^# Button\n\nButton is exposed as `window\.Fx\.Button`;/
    )
  })

  test("previews rely on the frame: no stylesheet or lib/bundle link (AC-07)", () => {
    const html = read(build.project, "components/Button/preview.html")
    assert.ok(!/<link\b/.test(html))
    assert.ok(!/<script[^>]*\bsrc=/.test(html))
  })

  test("Cover is a bare static card: no scripts, kit colors, window.<Ns> (AC-07)", () => {
    assert.deepEqual(
      readdirSync(path.join(build.project, "components/Cover")),
      ["preview.html"]
    )
    const html = read(build.project, "components/Cover/preview.html")
    assert.ok(!html.includes("<script"))
    assert.ok(html.includes("window.Fx"))
    assert.ok(html.includes('<p class="name">design-app</p>'))
    assert.deepEqual(
      [...html.matchAll(/fill="var\(--([\w-]+)\)"/g)].map((m) => m[1]),
      ["background", "foreground", "primary", "accent"]
    )
  })

  test("only the builder's escaping keeps </script and <!-- out of inlined story code (AC-21)", () => {
    // The fixture's notice plugin appends both after minification.
    const html = read(build.project, "components/Snippet/preview.html")
    const body = html.split("\n").slice(1).join("\n")
    assert.equal(body.match(/<\/script/g).length, 2, "only the two closers")
    assert.ok(!body.includes("<!--"))
    assert.ok(html.includes("notice <\\/script><\\!-- end"))
  })

  test("preview renders every story from its args and bundle (AC-07)", async () => {
    const doc = await openPreview(
      build.project,
      "components/Button/preview.html"
    )
    const buttons = [...doc.querySelectorAll("button.btn")].map(
      (b) => b.textContent
    )
    assert.deepEqual(buttons, ["Save", "Cancel"])
    assert.equal(doc.querySelector(".btn-ghost")?.textContent, "Cancel")
  })

  test("a story render() is used for compound components (AC-07)", async () => {
    const doc = await openPreview(build.project, "components/Card/preview.html")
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
    const html = read(build.project, "components/Button/preview.html")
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
