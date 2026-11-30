import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const repoRoot = path.resolve(appRoot, "../..")
const stylesheet = path.join(appRoot, "src/app/styles.css")
const css = readFileSync(stylesheet, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")

function unlayeredSelectors(source: string): string[] {
  const selectors: string[] = []
  let depth = 0
  let prelude = ""
  for (const char of source) {
    if (char === "{") {
      if (depth === 0) selectors.push(prelude.trim())
      depth += 1
      prelude = ""
    } else if (char === "}") {
      depth -= 1
      prelude = ""
    } else if (char === ";" && depth === 0) {
      prelude = ""
    } else if (depth === 0) {
      prelude += char
    }
  }
  return selectors.filter((selector) => !selector.startsWith("@"))
}

describe("app stylesheet", () => {
  it("has no unlayered universal-selector rule (it would beat every Tailwind utility)", () => {
    const universal = unlayeredSelectors(css).filter((selector) =>
      selector.includes("*")
    )

    expect(universal).toEqual([])
  })

  it("keeps every @source pointing at an existing path", () => {
    const sources = [...css.matchAll(/@source\s+(?:not\s+)?"([^"]+)"/g)].map(
      (match) => match[1] ?? ""
    )

    const targets = sources.map((source) =>
      path.resolve(path.dirname(stylesheet), source)
    )
    const isCaPlans = (target: string) => path.basename(target) === ".ca-plans"
    // `.ca-plans` only exists once a run has started: a product without it
    // stays green, but the path must still be the repo-root one.
    const wrongCaPlans = targets.filter(
      (target) =>
        isCaPlans(target) && target !== path.join(repoRoot, ".ca-plans")
    )
    const missing = targets.filter(
      (target) => !isCaPlans(target) && !existsSync(target)
    )

    expect(wrongCaPlans).toEqual([])
    expect(missing).toEqual([])
  })
})
