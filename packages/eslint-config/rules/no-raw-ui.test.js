import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, describe, it } from "node:test"

import { RuleTester } from "eslint"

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
      code: `<div style={{ color: "#fff" }}><a href="#fff" /></div>`,
      options: withKit,
      errors: literalColor,
    },
  ],
})
