import { render, waitFor } from "@testing-library/react"
import { expect } from "vitest"

import { server } from "./msw-server"

import type { RequestHandler } from "msw"
import type { ComponentType } from "react"

export type ComposedStory = ComponentType & {
  parameters: { msw?: RequestHandler[] | { handlers?: RequestHandler[] } }
}

export function mswHandlers(Story: ComposedStory): RequestHandler[] {
  const { msw } = Story.parameters
  return Array.isArray(msw) ? msw : (msw?.handlers ?? [])
}

/** Renders a composed story under the app preview, serving its `parameters.msw`. */
export async function renderStory(Story: ComposedStory) {
  server.use(...mswHandlers(Story))
  const view = render(<Story />)
  await waitFor(() => {
    expect(view.container.textContent).not.toBe("")
  })
  return view
}
