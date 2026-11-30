import { describe, expect, it } from "vitest"

import { mergePreviewParameters } from "../../../.storybook/preview-parameters"

describe("mergePreviewParameters", () => {
  it("adds product docs.theme next to the template docs.page", () => {
    const page = () => null
    const theme = { base: "dark" }

    expect(
      mergePreviewParameters({ docs: { page } }, { docs: { theme } })
    ).toEqual({ docs: { page, theme } })
  })

  it("lets the product replace a template value and add new keys", () => {
    expect(
      mergePreviewParameters(
        { layout: "padded", docs: { page: 1 } },
        { layout: "centered", backgrounds: { default: "dark" } }
      )
    ).toEqual({
      layout: "centered",
      docs: { page: 1 },
      backgrounds: { default: "dark" },
    })
  })

  it("replaces arrays instead of merging them", () => {
    expect(mergePreviewParameters({ list: [1, 2] }, { list: [3] })).toEqual({
      list: [3],
    })
  })

  it("returns the template parameters when the product sets none", () => {
    expect(mergePreviewParameters({ docs: { page: 1 } }, {})).toEqual({
      docs: { page: 1 },
    })
  })
})
