import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import baseConfig from "../../../vitest.config"
import config, {
  hasProposals,
  PROPOSALS_CHECK,
  proposalsInclude,
} from "../../../vitest.proposals.config"

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const repoRoot = path.resolve(appRoot, "../..")
const checkFile = path.join(appRoot, PROPOSALS_CHECK)

describe("proposals check wiring", () => {
  it("globs .ca-plans/*/design/*.stories.tsx at the repo root", () => {
    const source = readFileSync(checkFile, "utf8")
    const literal = /import\.meta\.glob<[\s\S]*?>\(\s*"([^"]+)"/.exec(
      source
    )?.[1]

    expect(literal).toBeDefined()
    expect(path.resolve(path.dirname(checkFile), literal ?? "")).toBe(
      path.join(repoRoot, ".ca-plans/*/design/*.stories.tsx")
    )
  })

  it("includes the check file in the proposals config only with proposals", () => {
    expect(existsSync(checkFile)).toBe(true)
    expect(proposalsInclude(true)).toEqual([PROPOSALS_CHECK])
    expect(proposalsInclude(false)).toEqual([])
    expect(config.test?.include).toEqual(proposalsInclude(hasProposals))
    expect(
      readFileSync(path.join(appRoot, "vitest.proposals.config.ts"), "utf8")
    ).toContain("include: proposalsInclude(hasProposals)")
  })

  it("keeps the check file out of the default suite", () => {
    const rel = PROPOSALS_CHECK.replace(/^\.\//, "")

    const include = baseConfig.test?.include ?? []

    expect(include.length).toBeGreaterThan(0)
    expect(include.some((glob) => path.matchesGlob(rel, glob))).toBe(false)
  })
})
