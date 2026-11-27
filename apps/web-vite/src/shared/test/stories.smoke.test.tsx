import { composeStories, setProjectAnnotations } from "@storybook/react-vite"
import { useQuery } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { http, HttpResponse, type RequestHandler } from "msw"
import { describe, expect, it, vi } from "vitest"

import * as previewAnnotations from "../../../.storybook/preview"

import { server } from "./msw-server"
import { useMswServer } from "./use-msw-server"

import type { Meta } from "@storybook/react-vite"
import type { ComponentType } from "react"

setProjectAnnotations([previewAnnotations])

type ComposedStory = ComponentType & { parameters: Record<string, unknown> }

const storyModules = import.meta.glob<Parameters<typeof composeStories>[0]>(
  "/src/**/*.stories.tsx",
  { eager: true }
)

const stories = Object.entries(storyModules).flatMap(([file, module]) =>
  Object.entries(composeStories(module)).map(
    ([name, Story]) => [`${file} › ${name}`, Story as ComposedStory] as const
  )
)

/** `parameters.msw` aceita lista de handlers ou `{ handlers: [...] }`. */
function mswHandlers(parameters: Record<string, unknown>): RequestHandler[] {
  const msw = parameters.msw
  const handlers = Array.isArray(msw)
    ? msw
    : (msw as { handlers?: unknown } | undefined)?.handlers
  return Array.isArray(handlers) ? (handlers as RequestHandler[]) : []
}

/**
 * Renderiza a story composta (decorators do preview inclusos), serve o
 * `parameters.msw` dela pelo `server` e espera algo ser montado. Story que
 * lança deixa o container vazio, e o waitFor rejeita.
 */
async function renderStory(Story: ComposedStory) {
  server.use(...mswHandlers(Story.parameters))
  const view = render(<Story />)
  await waitFor(() => {
    expect(view.container).not.toBeEmptyDOMElement()
  })
  return view.container
}

function fixtureStory(
  component: ComponentType,
  parameters: Record<string, unknown> = {}
) {
  const meta = { title: "Fixture/Story", component, parameters } as Meta
  const Story = composeStories({
    default: meta,
    Default: {},
  }).Default
  return Story
}

describe("stories smoke", () => {
  useMswServer()

  it("finds the story files of the template", () => {
    expect(Object.keys(storyModules).length).toBeGreaterThanOrEqual(3)
  })

  it.each(stories)("renders %s under the app preview", async (_name, Story) => {
    const view = await renderStory(Story)

    expect(view).not.toBeEmptyDOMElement()
  })

  it("serves parameters.msw handlers to the story", async () => {
    function Users() {
      const { data } = useQuery({
        queryKey: ["users"],
        queryFn: async () => {
          const response = await fetch("http://localhost:3000/story-users")
          return await response.text()
        },
      })
      return <p>{data ?? "carregando"}</p>
    }
    const Story = fixtureStory(Users, {
      msw: [
        http.get("http://localhost:3000/story-users", () =>
          HttpResponse.text("Ada")
        ),
      ],
    })

    await renderStory(Story)

    expect(await screen.findByText("Ada")).toBeInTheDocument()
  })

  it("serves the { handlers } form of parameters.msw", async () => {
    function Greeting() {
      const { data } = useQuery({
        queryKey: ["greeting"],
        queryFn: async () => {
          const response = await fetch("http://localhost:3000/story-greeting")
          return await response.text()
        },
      })
      return <p>{data ?? "carregando"}</p>
    }
    const Story = fixtureStory(Greeting, {
      msw: {
        handlers: [
          http.get("http://localhost:3000/story-greeting", () =>
            HttpResponse.text("Olá")
          ),
        ],
      },
    })

    await renderStory(Story)

    expect(await screen.findByText("Olá")).toBeInTheDocument()
  })

  it("rejects a story that throws under StoryRouter", async () => {
    function Broken(): never {
      throw new Error("story quebrada")
    }
    const Story = fixtureStory(Broken)
    // React 19 reporta o erro não capturado via window "error"; sem isto o
    // Vitest o conta como erro não tratado do run, além da rejeição esperada.
    const swallow = (event: Event) => {
      event.preventDefault()
    }
    window.addEventListener("error", swallow)
    vi.spyOn(console, "error").mockImplementation(() => undefined)

    await expect(renderStory(Story)).rejects.toThrow()

    window.removeEventListener("error", swallow)
  })
})
