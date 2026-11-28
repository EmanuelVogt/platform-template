import { spawnSync } from "node:child_process"
import path from "node:path"

import { describe, expect, it } from "vitest"

const APP_DIR = path.resolve(import.meta.dirname, "../../..")
const GENERATOR = path.resolve(
  APP_DIR,
  "../../scripts/platform/design-catalog.mjs"
)

describe("docs/design/catalog.md", () => {
  it("is fresh for the stories of this app", () => {
    const result = spawnSync(
      process.execPath,
      [GENERATOR, "--check", "--app", APP_DIR],
      { encoding: "utf8" }
    )

    expect(result.stderr).toBe("")
    expect(result.status).toBe(0)
  })
})
