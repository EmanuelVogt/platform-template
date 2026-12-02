import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import {
  AppGuard,
  ProductProviders,
  registerAppGuard,
  registerProductProviders,
} from "./seams"

import type { ReactNode } from "react"

describe("seams", () => {
  it("sem registro, passam os children adiante", () => {
    render(
      <ProductProviders>
        <AppGuard>
          <span>conteúdo</span>
        </AppGuard>
      </ProductProviders>
    )
    expect(screen.getByText("conteúdo")).toBeInTheDocument()
  })

  it("renderizam o componente registrado em volta dos children", () => {
    registerProductProviders(({ children }: { children: ReactNode }) => (
      <div data-testid="providers">{children}</div>
    ))
    registerAppGuard(({ children }: { children: ReactNode }) => (
      <div data-testid="guard">{children}</div>
    ))
    render(
      <ProductProviders>
        <AppGuard>
          <span>dentro</span>
        </AppGuard>
      </ProductProviders>
    )
    expect(screen.getByTestId("providers")).toContainElement(
      screen.getByTestId("guard")
    )
    expect(screen.getByTestId("guard")).toContainElement(
      screen.getByText("dentro")
    )
  })
})
