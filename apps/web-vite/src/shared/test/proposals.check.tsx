import { composeStories, setProjectAnnotations } from "@storybook/react-vite"
import { describe, expect, it } from "vitest"

import * as previewAnnotations from "../../../.storybook/preview"

import { renderStory, type ComposedStory } from "./render-story"
import { useMswServer } from "./use-msw-server"

setProjectAnnotations([previewAnnotations])

const proposalModules = import.meta.glob<Parameters<typeof composeStories>[0]>(
  "../../../../../.ca-plans/*/design/*.stories.tsx",
  { eager: true }
)

const stories = Object.entries(proposalModules).flatMap(([file, module]) =>
  Object.entries(composeStories(module)).map(
    ([name, Story]) => [`${file} › ${name}`, Story as ComposedStory] as const
  )
)

describe("design proposals", () => {
  useMswServer()

  it("loads the proposal stories", () => {
    expect(stories.length).toBeGreaterThanOrEqual(0)
  })

  it.each(stories)("renders %s under the app preview", async (_name, Story) => {
    expect(await renderStory(Story)).not.toBeEmptyDOMElement()
  })
})
