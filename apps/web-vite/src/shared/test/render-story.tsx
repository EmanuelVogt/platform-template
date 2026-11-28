import { render, waitFor } from "@testing-library/react"
import { expect } from "vitest"

import { server } from "./msw-server"

import type { RequestHandler } from "msw"
import type { ComponentType } from "react"

export type ComposedStory = ComponentType & {
  parameters: Record<string, unknown>
}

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
export async function renderStory(Story: ComposedStory) {
  server.use(...mswHandlers(Story.parameters))
  const view = render(<Story />)
  await waitFor(() => {
    expect(view.container).not.toBeEmptyDOMElement()
  })
  return view.container
}
