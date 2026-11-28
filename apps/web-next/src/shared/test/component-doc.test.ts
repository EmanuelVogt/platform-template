import { describe, expect, it } from "vitest"

import { componentDocFor } from "../../../.storybook/component-doc"

const docs = {
  "../src/shared/ui/button.md": "# Button doc",
  "../src/widgets/orders/ui/order-card.md": "# Order card doc",
}

describe("componentDocFor", () => {
  it("returns the sibling .md of a shared/ui story file", () => {
    expect(componentDocFor("./src/shared/ui/button.stories.tsx", docs)).toBe(
      "# Button doc"
    )
  })

  it("returns the sibling .md of a widget story file", () => {
    expect(
      componentDocFor("./src/widgets/orders/ui/order-card.stories.tsx", docs)
    ).toBe("# Order card doc")
  })

  it("returns undefined when the component has no sibling .md", () => {
    expect(
      componentDocFor("./src/shared/ui/input.stories.tsx", docs) ?? "no doc"
    ).toBe("no doc")
  })
})
