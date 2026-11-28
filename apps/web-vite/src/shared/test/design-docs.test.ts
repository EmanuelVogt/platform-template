import { describe, expect, it } from "vitest"

import {
  designDocEntries,
  designDocsEmptyText,
} from "../../../.storybook/design-docs"

const base = "../../../docs/design"

describe("designDocEntries", () => {
  it("puts README first, then the remaining files in path order", () => {
    const entries = designDocEntries({
      [`${base}/patterns/forms.md`]: "forms",
      [`${base}/catalog.md`]: "catalog",
      [`${base}/README.md`]: "readme",
      [`${base}/patterns/a-tables.md`]: "tables",
    })

    expect(entries.map((entry) => entry.path)).toEqual([
      `${base}/README.md`,
      `${base}/catalog.md`,
      `${base}/patterns/a-tables.md`,
      `${base}/patterns/forms.md`,
    ])
  })

  it("keeps the raw text of each file", () => {
    expect(designDocEntries({ [`${base}/README.md`]: "# Brand" })).toEqual([
      { path: `${base}/README.md`, text: "# Brand" },
    ])
  })

  it("returns a single entry when only README exists", () => {
    expect(designDocEntries({ [`${base}/README.md`]: "readme" })).toHaveLength(
      1
    )
  })

  it("returns the empty-state text, without throwing, when there are no docs", () => {
    expect(designDocEntries({})).toEqual([
      { path: "", text: designDocsEmptyText },
    ])
    expect(designDocsEmptyText.length).toBeGreaterThan(0)
  })
})
