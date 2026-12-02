import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import assert from "node:assert/strict"
import { after, describe, it } from "node:test"

import { Linter, RuleTester } from "eslint"

import { noRawUi } from "./no-raw-ui.js"

RuleTester.describe = describe
RuleTester.it = it

const roots = []

function kit(files) {
  const root = mkdtempSync(path.join(tmpdir(), "no-raw-ui-"))
  roots.push(root)
  mkdirSync(root, { recursive: true })
  for (const file of files) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, "export {}\n")
  }
  return root
}

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

const withKit = [{ kitDir: kit(["button/button.tsx"]) }]
const kitOnlyStories = [
  { kitDir: kit(["button/button.stories.tsx", "button/button.test.tsx"]) },
]
const emptyKit = [{ kitDir: kit([]) }]
const missingKit = [{ kitDir: path.join(tmpdir(), "no-raw-ui-missing-kit") }]

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
})

const rawElement = [{ messageId: "rawElement" }]
const literalColor = [{ messageId: "literalColor" }]

ruleTester.run("no-raw-ui", noRawUi, {
  valid: [
    { code: `<Button>Save</Button>`, options: withKit },
    {
      code: `<div className="bg-primary text-foreground" />`,
      options: withKit,
    },
    { code: `<a href="#fff">top</a>`, options: withKit },
    { code: `<Link to="#abc123" />`, options: withKit },
    { code: `<a href="#feed" />`, options: withKit },
    { code: `const a = { href: "#feed" }`, options: withKit },
    { code: `const a = { "to": "#feed" }`, options: withKit },
    { code: "const a = { href: `#feed` }", options: withKit },
    { code: `<Nav itemHref="#feed" />`, options: withKit },
    { code: `const a = { itemHref: "#feed" }`, options: withKit },
    { code: `import x from "#ffffff"`, options: withKit },
    { code: `const id = "#ab"`, options: withKit },
    {
      code: `<button>x</button>`,
      options: withKit,
      filename: "/repo/apps/web/src/shared/ui/button/button.tsx",
    },
    {
      code: `<div style={{ color: "#fff" }} />`,
      options: withKit,
      filename: "/repo/apps/web/src/shared/ui/card/card.tsx",
    },
    { code: `<button>x</button>`, options: emptyKit },
    { code: `<div style={{ color: "#ff0000" }} />`, options: emptyKit },
    { code: `<input />`, options: kitOnlyStories },
    { code: `<input />`, options: missingKit },
  ],
  invalid: [
    { code: `<button>x</button>`, options: withKit, errors: rawElement },
    { code: `<input type="text" />`, options: withKit, errors: rawElement },
    {
      code: `<select><option /></select>`,
      options: withKit,
      errors: rawElement,
    },
    { code: `<textarea />`, options: withKit, errors: rawElement },
    {
      code: `<div style={{ color: "#ff0000" }} />`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `<div className="bg-[#fff]" />`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `const c = "rgb(0, 0, 0)"`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `const c = "rgba(0 0 0 / 50%)"`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `const c = "hsl(10 20% 30%)"`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: "const c = `border-[#12345678]`",
      options: withKit,
      errors: literalColor,
    },
    {
      code: `const a = { color: "#feed" }`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `<Box style={{ color: "#fff" }} />`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `<Nav itemColor="#feed" />`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `const a = { href: { color: "#feed" } }`,
      options: withKit,
      errors: literalColor,
    },
    {
      code: `<div style={{ color: "#fff" }}><a href="#fff" /></div>`,
      options: withKit,
      errors: literalColor,
    },
  ],
})

describe("no-raw-ui — default kit dir resolved from cwd", () => {
  function lintFrom(cwd, code) {
    const linter = new Linter({ cwd, configType: "flat" })
    return linter.verify(
      code,
      [
        {
          files: ["**/*.tsx"],
          languageOptions: {
            parserOptions: { ecmaFeatures: { jsx: true } },
          },
          plugins: { local: { rules: { "no-raw-ui": noRawUi } } },
          rules: { "local/no-raw-ui": "error" },
        },
      ],
      { filename: path.join(cwd, "src/pages/home/home.tsx") }
    )
  }

  it("flags a raw element when cwd/src/shared/ui holds a component", () => {
    const cwd = kit(["src/shared/ui/button/button.tsx"])
    const messages = lintFrom(cwd, "const a = <button>x</button>")
    assert.deepEqual(
      messages.map((m) => m.messageId),
      ["rawElement"]
    )
  })

  it("flags a literal color when cwd/src/shared/ui holds a component", () => {
    const cwd = kit(["src/shared/ui/button/button.tsx"])
    const messages = lintFrom(cwd, 'const c = "rgb(0, 0, 0)"')
    assert.deepEqual(
      messages.map((m) => m.messageId),
      ["literalColor"]
    )
  })

  it("does not flag when cwd/src/shared/ui holds no component", () => {
    const cwd = kit(["src/shared/ui/button/button.stories.tsx"])
    assert.deepEqual(lintFrom(cwd, "const a = <button>x</button>"), [])
  })

  it("does not flag when cwd has no src/shared/ui at all", () => {
    const cwd = kit(["src/shared/kit/button/button.tsx"])
    assert.deepEqual(lintFrom(cwd, "const a = <button>x</button>"), [])
  })
})
