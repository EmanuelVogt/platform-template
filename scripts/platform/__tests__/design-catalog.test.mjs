import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"

import { runDesignCatalog } from "../design-catalog.mjs"

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../design-catalog.mjs"
)

const roots = []

function fixtureRepo(files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "design-catalog-"))
  roots.push(root)
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  return root
}

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function run(root, argv) {
  const out = { log: [], error: [] }
  const code = runDesignCatalog({
    argv,
    repoRoot: root,
    cwd: root,
    log: (line) => out.log.push(line),
    error: (line) => out.error.push(line),
  })
  return { code, ...out }
}

const APP = "apps/web-vite"
const CATALOG = "docs/design/catalog.md"

const BUTTON_STORY = `import type { Meta } from "@storybook/react-vite"
const meta = { title: "UI/Button", component: Button } satisfies Meta<typeof Button>
export default meta
export const Primary = {}
export const WithIcon = {}
`
const BUTTON = `/**
 * Primary action trigger.
 * Second line.
 */
export function Button() {}
`
const HEADER_STORY = `export default { title: "Widgets/Header" }
export const Default = {}
`
const HEADER = `import { x } from "y"

/** App header with the user menu. */
export function Header() {}
`
const SHELL_STORY = `export default { title: "Layouts/AppShell" }
export const Default = {}
`
const PAGE_STORY = `export default { title: "Screens/home/HomePage" }
export const Default = {}
`

function populatedRepo(extra = {}) {
  return fixtureRepo({
    [`${APP}/src/shared/ui/button/button.stories.tsx`]: BUTTON_STORY,
    [`${APP}/src/shared/ui/button/button.tsx`]: BUTTON,
    [`${APP}/src/widgets/header/ui/header.stories.tsx`]: HEADER_STORY,
    [`${APP}/src/widgets/header/ui/header.tsx`]: HEADER,
    [`${APP}/src/app/layouts/app-shell.stories.tsx`]: SHELL_STORY,
    [`${APP}/src/pages/home/ui/home-page.stories.tsx`]: PAGE_STORY,
    ...extra,
  })
}

test("writes one line per UI/Widgets/Layouts entry, grouped, with import, summary and story ids", () => {
  const root = populatedRepo()

  const { code } = run(root, ["--app", APP])

  assert.equal(code, 0)
  const catalog = readFileSync(path.join(root, CATALOG), "utf8")
  assert.match(catalog, /^# Component catalog\n/)
  assert.match(catalog, /`pnpm design:catalog`/)
  const lines = catalog.split("\n").filter((line) => line.startsWith("- "))
  assert.deepEqual(lines, [
    "- **UI/Button** · `@/shared/ui/button/button` · Primary action trigger. · stories: `ui-button--primary`, `ui-button--with-icon`",
    "- **Widgets/Header** · `@/widgets/header` · App header with the user menu. · stories: `widgets-header--default`",
    "- **Layouts/AppShell** · `@/app/layouts/app-shell` · stories: `layouts-appshell--default`",
  ])
  const headings = catalog.split("\n").filter((line) => line.startsWith("## "))
  assert.deepEqual(headings, ["## UI", "## Widgets", "## Layouts"])
})

test("does not list Screens or Design System stories", () => {
  const root = populatedRepo({
    [`${APP}/src/shared/x/design.stories.tsx`]: `export default { title: "Design System/Overview" }\nexport const Default = {}\n`,
  })

  run(root, ["--app", APP])

  const catalog = readFileSync(path.join(root, CATALOG), "utf8")
  assert.doesNotMatch(catalog, /Screens|Design System/)
})

test("--check passes right after generating", () => {
  const root = populatedRepo()
  run(root, ["--app", APP])

  const { code, error } = run(root, ["--check", "--app", APP])

  assert.equal(code, 0)
  assert.deepEqual(error, [])
})

test("--check fails naming the command when the file is stale", () => {
  const root = populatedRepo()
  run(root, ["--app", APP])
  writeFileSync(
    path.join(root, APP, "src/shared/ui/button/button.stories.tsx"),
    `${BUTTON_STORY}export const Disabled = {}\n`
  )

  const { code, error } = run(root, ["--check", "--app", APP])

  assert.equal(code, 1)
  assert.match(error.join("\n"), /stale.*pnpm design:catalog/)
})

test("--check fails naming the command when entries exist and the file is missing", () => {
  const root = populatedRepo()

  const { code, error } = run(root, ["--check", "--app", APP])

  assert.equal(code, 1)
  assert.match(error.join("\n"), /missing.*pnpm design:catalog/)
  assert.equal(existsSync(path.join(root, CATALOG)), false)
})

test("no entries and no file: --check exits 0 and nothing is written", () => {
  const root = fixtureRepo({
    [`${APP}/src/pages/home/ui/home-page.stories.tsx`]: PAGE_STORY,
  })

  const check = run(root, ["--check", "--app", APP])
  const generate = run(root, ["--app", APP])

  assert.equal(check.code, 0)
  assert.equal(generate.code, 0)
  assert.equal(existsSync(path.join(root, CATALOG)), false)
})

test("defaults to apps/web-vite when apps/web is absent", () => {
  const root = populatedRepo()

  const { code } = run(root, [])

  assert.equal(code, 0)
  assert.match(readFileSync(path.join(root, CATALOG), "utf8"), /UI\/Button/)
})

test("the CLI exits 1 and names the command when --check finds entries without a catalog", () => {
  const root = populatedRepo()

  const result = spawnSync(
    process.execPath,
    [SCRIPT, "--check", "--app", path.join(root, APP)],
    { encoding: "utf8" }
  )

  assert.equal(result.status, 1)
  assert.match(result.stderr, /pnpm design:catalog/)
})

function summaryLine(root, title) {
  run(root, ["--app", APP])
  const catalog = readFileSync(path.join(root, CATALOG), "utf8")
  return catalog.split("\n").find((line) => line.includes(`**${title}**`))
}

test("a JSDoc on a non-exported declaration never leaks into the summary of a later exported one", () => {
  const root = fixtureRepo({
    [`${APP}/src/shared/ui/tooltip/tooltip.stories.tsx`]: `export default { title: "UI/Tooltip" }\nexport const Default = {}\n`,
    [`${APP}/src/shared/ui/tooltip/tooltip.tsx`]: `/** Internal helper. */
function helper() {}

/** Other. */
export function TooltipContent() {}
`,
  })

  const line = summaryLine(root, "UI/Tooltip")

  assert.match(line, / · Other\. · /)
  assert.doesNotMatch(line, /Internal helper/)
})

test("a JSDoc on a declaration exported through an export list becomes the summary", () => {
  const root = fixtureRepo({
    [`${APP}/src/shared/ui/tooltip/tooltip.stories.tsx`]: `export default { title: "UI/Tooltip" }\nexport const Default = {}\n`,
    [`${APP}/src/shared/ui/tooltip/tooltip.tsx`]: `/** Hover hint. */
function Tooltip() {}

function Other() {}

export { Tooltip, Other as Alias }
`,
  })

  const line = summaryLine(root, "UI/Tooltip")

  assert.match(line, / · Hover hint\. · stories:/)
})

test("a JSDoc on a declaration absent from every export list yields no summary", () => {
  const root = fixtureRepo({
    [`${APP}/src/shared/ui/tooltip/tooltip.stories.tsx`]: `export default { title: "UI/Tooltip" }\nexport const Default = {}\n`,
    [`${APP}/src/shared/ui/tooltip/tooltip.tsx`]: `/** Private. */
function helper() {}

export { Tooltip }
`,
  })

  const line = summaryLine(root, "UI/Tooltip")

  assert.doesNotMatch(line, /Private/)
})

test("a JSDoc before a non-declaration never absorbs a later comment into its summary", () => {
  const root = fixtureRepo({
    [`${APP}/src/shared/ui/tooltip/tooltip.stories.tsx`]: `export default { title: "UI/Tooltip" }\nexport const Default = {}\n`,
    [`${APP}/src/shared/ui/tooltip/tooltip.tsx`]: `/** Orphan. */
type Props = {}

/** Real. */
export function Tooltip() {}
`,
  })

  const line = summaryLine(root, "UI/Tooltip")

  assert.match(line, / · Real\. · /)
  assert.doesNotMatch(line, /Orphan/)
})

test("a JSDoc on an exported prop type or interface never becomes the summary of the component", () => {
  const root = fixtureRepo({
    [`${APP}/src/shared/ui/button/button.stories.tsx`]: `export default { title: "UI/Button" }\nexport const Default = {}\n`,
    [`${APP}/src/shared/ui/button/button.tsx`]: `/** Props of the button. */
export type ButtonProps = {}

/** Options of the button. */
export interface ButtonOptions {}

/** Clickable action. */
export function Button() {}
`,
  })

  const line = summaryLine(root, "UI/Button")

  assert.match(line, / · Clickable action\. · /)
  assert.doesNotMatch(line, /Props of|Options of/)
})

test("the story's meta component picks the declaration with that name", () => {
  const root = fixtureRepo({
    [`${APP}/src/shared/ui/card/card.stories.tsx`]: `export default { title: "UI/Card", component: Card }\nexport const Default = {}\n`,
    [`${APP}/src/shared/ui/card/card.tsx`]: `/** Card header. */
export function CardHeader() {}

/** Surface container. */
export const Card = () => null
`,
  })

  const line = summaryLine(root, "UI/Card")

  assert.match(line, / · Surface container\. · /)
  assert.doesNotMatch(line, /Card header/)
})
