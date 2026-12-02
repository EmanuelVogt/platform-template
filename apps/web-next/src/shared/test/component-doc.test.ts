import { describe, expect, it } from "vitest"

import { componentDocFor } from "../../../.storybook/component-doc"

const docs = {
  "../src/shared/ui/button.md": "# Button",
  "../src/widgets/header/ui/header.md": "# Header",
}

describe("componentDocFor", () => {
  it("maps a shared/ui CSF file to the raw text of its sibling .md", () => {
    expect(componentDocFor("./src/shared/ui/button.stories.tsx", docs)).toBe(
      "# Button"
    )
  })

  it("maps a widgets/<slice>/ui CSF file to its sibling .md", () => {
    expect(
      componentDocFor("./src/widgets/header/ui/header.stories.tsx", docs)
    ).toBe("# Header")
  })

  it("returns undefined when the sibling .md is absent", () => {
    expect(
      componentDocFor("./src/shared/ui/card.stories.tsx", docs) ?? "no doc"
    ).toBe("no doc")
  })
})
