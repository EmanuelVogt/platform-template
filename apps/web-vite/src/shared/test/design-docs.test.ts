import { describe, expect, it } from "vitest"

import {
  designDocEntries,
  EMPTY_DESIGN_DOCS,
} from "../../../.storybook/design-docs"

const key = (path: string) => `../../../docs/design/${path}`

describe("designDocEntries", () => {
  it("puts the README first, then the rest in path order", () => {
    const entries = designDocEntries({
      [key("tokens/colors.md")]: "colors",
      [key("README.md")]: "readme",
      [key("catalog.md")]: "catalog",
    })

    expect(entries.map((entry) => entry.path)).toEqual([
      "README.md",
      "catalog.md",
      "tokens/colors.md",
    ])
  })

  it("keeps each file's raw text", () => {
    expect(designDocEntries({ [key("README.md")]: "# DS" })).toEqual([
      { path: "README.md", text: "# DS" },
    ])
  })

  it("yields one entry when only the README exists", () => {
    expect(designDocEntries({ [key("README.md")]: "# DS" })).toHaveLength(1)
  })

  it("yields no entries, without throwing, when there are no docs", () => {
    expect(designDocEntries({})).toEqual([])
    expect(EMPTY_DESIGN_DOCS).toMatch(/No design docs/)
  })
})
