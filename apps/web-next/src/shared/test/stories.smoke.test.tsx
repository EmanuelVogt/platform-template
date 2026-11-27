/// <reference types="vite/types/importMeta.d.ts" />
import {
  composeStories,
  composeStory,
  setProjectAnnotations,
} from "@storybook/react"
import { render, screen, waitFor } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { useEffect, useState } from "react"
import { describe, expect, it } from "vitest"

import preview from "../../../.storybook/preview"

import { mockRouter } from "./mock-router"
import { server } from "./msw-server"
import { useMswServer } from "./use-msw-server"

import type { Meta, StoryFn } from "@storybook/react"
import type { RequestHandler } from "msw"
import type { ComponentType } from "react"

type ComposedStory = ComponentType & {
  parameters: { msw?: RequestHandler[] | { handlers?: RequestHandler[] } }
}

setProjectAnnotations(preview)
mockRouter()

const storyModules = import.meta.glob<Record<string, unknown>>(
  "../../**/*.stories.tsx",
  { eager: true }
)

const composedStories = Object.entries(storyModules).flatMap(
  ([file, storyModule]) =>
    Object.entries(
      composeStories(storyModule as Parameters<typeof composeStories>[0])
    ).map(
      ([name, Story]) => [`${file} ${name}`, Story as ComposedStory] as const
    )
)

function mswHandlers(Story: ComposedStory): RequestHandler[] {
  const { msw } = Story.parameters
  return Array.isArray(msw) ? msw : (msw?.handlers ?? [])
}

/** Renders a composed story under the app preview, serving its `parameters.msw`. */
async function renderStory(Story: ComposedStory) {
  server.use(...mswHandlers(Story))
  const view = render(<Story />)
  await waitFor(() => {
    expect(view.container.textContent).not.toBe("")
  })
  return view
}

function fixture(
  component: ComponentType,
  msw?: RequestHandler[] | { handlers: RequestHandler[] }
) {
  const meta: Meta = { title: "Fixture", component }
  const story: StoryFn = { parameters: { msw } } as unknown as StoryFn
  return composeStory(story, meta) as unknown as ComposedStory
}

describe("stories smoke", () => {
  useMswServer()

  it("finds at least three story files", () => {
    expect(Object.keys(storyModules).length).toBeGreaterThanOrEqual(3)
  })

  it.each(composedStories)("renders %s", async (_name, Story) => {
    const { container } = await renderStory(Story)

    expect(container.textContent).not.toBe("")
  })

  it.each([
    ["an array", (h: RequestHandler[]) => h],
    ["a {handlers} object", (h: RequestHandler[]) => ({ handlers: h })],
  ])("serves a story's parameters.msw as %s", async (_shape, wrap) => {
    function Fetcher() {
      const [text, setText] = useState("loading")
      useEffect(() => {
        void fetch("http://localhost/story-data")
          .then((res) => res.json() as Promise<{ text: string }>)
          .then((body) => {
            setText(body.text)
          })
      }, [])
      return <p>{text}</p>
    }
    const Story = fixture(
      Fetcher,
      wrap([
        http.get("http://localhost/story-data", () =>
          HttpResponse.json({ text: "served by msw" })
        ),
      ])
    )

    await renderStory(Story)

    expect((await screen.findByText("served by msw")).textContent).toBe(
      "served by msw"
    )
  })

  it.each(
    Object.entries(storyModules).filter(([file]) => file.includes("/_pages/"))
  )("titles the page story %s Screens/<slice>/<Component>", (file, mod) => {
    const meta = mod.default as Meta
    const slice = /\/_pages\/([^/]+)\//.exec(file)?.[1]
    const component = (meta.component as { name: string }).name

    expect(meta.title).toBe(`Screens/${slice}/${component}`)
    expect(meta.tags).toContain("autodocs")
  })

  it("fails the helper when a story throws", async () => {
    function Thrower(): never {
      throw new Error("story exploded")
    }
    const Story = fixture(Thrower)

    await expect(renderStory(Story)).rejects.toThrow("story exploded")
  })
})
