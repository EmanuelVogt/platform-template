import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.join(TESTS_DIR, "../../..")

const read = (relative) => readFileSync(path.join(ROOT_DIR, relative), "utf8")

const STORIES_GLOB = "**/*.stories.tsx"
const SRC_STORIES_GLOB = "src/**/*.stories.tsx"
const FLOOR_KEYS = ["statements", "branches", "functions", "lines"]

test("AC-04: vite — vitest.coverage.mts exclui stories e mantém piso 90", () => {
  const source = read("vitest.coverage.mts")
  assert.ok(
    source.includes(`"${STORIES_GLOB}"`),
    "coverage.exclude deve conter **/*.stories.tsx"
  )
  const thresholds = source.slice(source.indexOf("thresholds:"))
  for (const key of FLOOR_KEYS) {
    assert.match(thresholds, new RegExp(`${key}: 90`))
  }
})

test("AC-04: next — vitest.config.ts exclui stories e mantém piso 90", () => {
  const source = read("apps/web-next/vitest.config.ts")
  assert.ok(
    source.includes(`"${SRC_STORIES_GLOB}"`),
    "coverage.exclude deve conter src/**/*.stories.tsx"
  )
  const thresholds = source.slice(source.indexOf("thresholds:"))
  for (const key of FLOOR_KEYS) {
    assert.match(thresholds, new RegExp(`${key}: 90`))
  }
})

test("AC-23: copier.yml mantém os seams de UI em _skip_if_exists", () => {
  const { _skip_if_exists: skipIfExists } = parseYaml(read("copier.yml"))
  assert.ok(skipIfExists.includes("apps/web/.storybook/preview.product.tsx"))
  assert.ok(skipIfExists.includes("apps/web/.storybook/manager.product.ts"))
  assert.ok(skipIfExists.includes("docs/design/README.md"))
})

for (const stack of ["web-vite", "web-next"]) {
  const dir = `apps/${stack}/.storybook`

  test(`${stack}: preview.tsx deep-merges productParameters and tolerates a decorators-only seam`, () => {
    const preview = read(`${dir}/preview.tsx`)
    assert.match(preview, /mergePreviewParameters\(/)
    assert.match(preview, /productParameters\s*=\s*\{\}/)
    assert.match(
      preview,
      /import \* as productSeam from "\.\/preview\.product"/
    )
    assert.match(preview, /\.\.\.productDecorators/)
    assert.match(
      read(`${dir}/preview.product.tsx`),
      /export const productParameters/
    )
  })

  test(`${stack}: manager.ts applies the manager.product.ts seam`, () => {
    const manager = read(`${dir}/manager.ts`)
    assert.match(manager, /from "\.\/manager\.product"/)
    assert.match(manager, /addons\.setConfig\(productManagerConfig\)/)
    assert.match(
      read(`${dir}/manager.product.ts`),
      /export const productManagerConfig/
    )
  })
}

test("AC-23: a tabela de ownership atribui os dois seams ao produto", () => {
  const table = read("docs/dev/template.md")
  assert.match(
    table,
    /\|[^|]*\|\s*product[^|]*\|\s*`apps\/web\/\.storybook\/preview\.product\.tsx`/
  )
  assert.match(table, /\|[^|]*\|\s*product[^|]*\|\s*`docs\/design\/README\.md`/)
})
