import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { after, before, describe, test } from "node:test"

import {
  cleanup,
  copyFixture,
  FIXTURE,
  loadBundle,
  read,
  REPO_ROOT,
  runBuilder,
  scratch,
} from "./fixtures/design-app/harness.mjs"

const COMPONENTS = ["Badge", "Button", "Card", "Counter", "Snippet"]

function render(window, element) {
  const host = window.document.getElementById("root")
  const root = window.ReactDOM.createRoot(host)
  window.ReactDOM.flushSync(() => root.render(element))
  return host
}

describe("bundle on the fixture app", () => {
  let cwd
  let build
  before(() => {
    cwd = scratch()
    build = runBuilder({ cwd })
  })
  after(() => cleanup(cwd))

  test("exits 0 and writes bundle, css and React libs (AC-07)", () => {
    assert.equal(build.status, 0, build.stderr)
    for (const rel of [
      "components/bundle.js",
      "components/bundle.css",
      "components/lib/react.production.js",
      "components/lib/react-dom.production.js",
    ]) {
      assert.ok(existsSync(path.join(build.project, rel)), rel)
    }
    assert.deepEqual(
      readdirSync(path.join(build.project, "components/lib")).sort(),
      ["react-dom.production.js", "react.production.js"]
    )
  })

  test("bundle.css carries the theme CSS and the app PostCSS plugin ran (AC-07)", () => {
    const css = read(build.project, "components/bundle.css")
    assert.match(css, /--background:oklch\(/)
    assert.match(css, /--postcss-ran:1/)
  })

  test("the app Vite plugin ran; its build/server settings were not inherited (AC-07)", () => {
    const js = read(build.project, "components/bundle.js")
    assert.ok(js.includes("plugin-ran"))
    assert.ok(!js.includes("__APP_PLUGIN__"))
    assert.ok(!existsSync(path.join(FIXTURE, "should-not-be-used")))
  })

  // The fixture's notice plugin appends `</script` and `<!--` after
  // minification, so only the builder's own escaping can remove them.
  test("bundle.js is self-contained and HTML-safe (AC-21)", () => {
    const js = read(build.project, "components/bundle.js")
    assert.ok(!js.includes("require("), "no require(")
    assert.ok(!js.includes("process.env"), "no process.env")
    assert.ok(!js.includes("</script"), "no </script")
    assert.ok(!js.includes("<!--"), "no <!--")
    assert.ok(!js.includes("react.transitional.element"), "no React copy")
    assert.ok(js.includes("notice <\\/script><\\!-- end"), "notice escaped")
  })

  test("line 1 is the @ds-bundle header naming the UI/* titles (AC-21)", () => {
    const first = read(build.project, "components/bundle.js").split("\n")[0]
    const match = /^\/\* @ds-bundle: (.*) \*\/$/.exec(first)
    assert.ok(match, first)
    const header = JSON.parse(match[1])
    assert.equal(header.format, 4)
    assert.equal(header.namespace, "Fx")
    assert.deepEqual(
      header.components.map((c) => c.title),
      COMPONENTS.map((c) => `UI/${c}`)
    )
    assert.deepEqual(
      header.components.map((c) => c.name),
      COMPONENTS
    )
  })

  test("React libs expose React 19 on window (AC-07)", () => {
    const window = loadBundle(build.project)
    assert.match(window.React.version, /^19\./)
    assert.equal(typeof window.ReactDOM.createRoot, "function")
  })

  test("every window.Fx component renders after the lib files (AC-08)", () => {
    const window = loadBundle(build.project)
    assert.deepEqual(
      COMPONENTS.filter((name) => typeof window.Fx[name] === "function"),
      COMPONENTS
    )
    const { React, Fx } = window
    const host = render(
      window,
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Fx.Button, null, "Save"),
        React.createElement(
          Fx.Card,
          null,
          React.createElement(Fx.CardTitle, null, "Plan")
        ),
        React.createElement(Fx.Badge, null, "New"),
        React.createElement(Fx.Counter),
        React.createElement(Fx.Snippet)
      )
    )
    assert.equal(host.querySelector("button.btn")?.textContent, "Save")
    assert.equal(
      host.querySelector("button.btn")?.getAttribute("data-plugin"),
      "plugin-ran"
    )
    assert.equal(host.querySelector("h3.card-title")?.textContent, "Plan")
    assert.equal(host.querySelector("span[data-tone]")?.textContent, "New")
    assert.equal(
      host.querySelector("code")?.textContent,
      "</script><!-- inline -->"
    )
  })

  test("a CJS dependency that requires react keeps working state (AC-21)", () => {
    const window = loadBundle(build.project)
    const host = render(window, window.React.createElement(window.Fx.Counter))
    const button = host.querySelector("button")
    assert.equal(button.textContent, "count:0")
    window.ReactDOM.flushSync(() => button.click())
    assert.equal(button.textContent, "count:1")
  })
})

describe("app without a Vite config", () => {
  test("tsconfig paths and PostCSS still apply (AC-07)", () => {
    const cwd = scratch()
    try {
      const app = copyFixture(cwd)
      cleanup(path.join(app, "vite.config.mjs"))
      const build = runBuilder({ cwd, app })
      assert.equal(build.status, 0, build.stderr)
      const js = read(build.project, "components/bundle.js")
      assert.ok(js.includes("__APP_PLUGIN__"), "app config was not loaded")
      assert.match(
        read(build.project, "components/bundle.css"),
        /--postcss-ran:1/
      )
    } finally {
      cleanup(cwd)
    }
  })
})

describe("build errors write nothing (AC-22)", () => {
  function expectFailure({ args = [], mutate, pattern }) {
    const cwd = scratch()
    try {
      const app = copyFixture(cwd)
      mutate?.(app)
      const build = runBuilder({ cwd, app, args })
      assert.notEqual(build.status, 0)
      assert.match(build.stderr, pattern)
      assert.ok(!existsSync(build.outRoot), "nothing written")
    } finally {
      cleanup(cwd)
    }
  }

  for (const bad of ["lower", "1Abc", "React", "ReactDOM", "Has-Dash"]) {
    test(`namespace "${bad}"`, () => {
      expectFailure({ args: ["--namespace", bad], pattern: /namespace/ })
    })
  }

  test("two files exporting one name", () => {
    expectFailure({
      mutate: (app) =>
        writeFileSync(
          path.join(app, "src/shared/ui/dup.tsx"),
          "export function Button() {\n  return <i />\n}\n"
        ),
      pattern: /"Button".*two files/,
    })
  })

  test("a story file whose title cannot be read", () => {
    expectFailure({
      mutate: (app) =>
        writeFileSync(
          path.join(app, "src/shared/ui/odd.stories.tsx"),
          "const t = 'UI/Odd'\n\nexport default { title: t }\n"
        ),
      pattern: /odd\.stories\.tsx/,
    })
  })

  test("shared/ui .ts importing next/* names the file, no stack", () => {
    expectFailure({
      mutate: (app) =>
        writeFileSync(
          path.join(app, "src/shared/ui/nav.ts"),
          'import { useRouter } from "next/navigation"\n\nexport const nav = useRouter\n'
        ),
      pattern: /nav\.ts imports next\/\*/,
    })
  })

  test("shared/ui importing next/*", () => {
    expectFailure({
      mutate: (app) =>
        writeFileSync(
          path.join(app, "src/shared/ui/link.tsx"),
          'import Link from "next/link"\n\nexport const L = Link\n'
        ),
      pattern: /next\/\*/,
    })
  })
})

test(".design-system/ is git-ignored (AC-13)", () => {
  const result = spawnSync("git", ["check-ignore", "-q", ".design-system/x"], {
    cwd: REPO_ROOT,
  })
  assert.equal(result.status, 0)
})
