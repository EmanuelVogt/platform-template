/// <reference types="vite/types/importMeta.d.ts" />
import { composeStories, setProjectAnnotations } from "@storybook/react"
import { describe, it } from "vitest"

import preview from "../../../.storybook/preview"

import { mockRouter } from "./mock-router"
import { renderStory } from "./render-story"
import { useMswServer } from "./use-msw-server"

import type { ComposedStory } from "./render-story"

setProjectAnnotations(preview)
mockRouter()

const proposalModules = import.meta.glob<Record<string, unknown>>(
  "../../../../../.ca-plans/*/design/*.stories.tsx",
  { eager: true }
)

const proposals = Object.entries(proposalModules).flatMap(([file, mod]) =>
  Object.entries(
    composeStories(mod as Parameters<typeof composeStories>[0])
  ).map(([name, Story]) => [`${file} ${name}`, Story as ComposedStory] as const)
)

describe("design proposals", () => {
  useMswServer()

  if (proposals.length === 0) {
    it.skip("has no proposals under .ca-plans/*/design")
    return
  }

  it.each(proposals)("renders %s", async (_name, Story) => {
    await renderStory(Story)
  })
})
