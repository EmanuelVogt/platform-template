import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type * as Shell from "./shell"

// O registro é estado de módulo: cada teste carrega um `shell` novo.
async function mount(path: string, register?: (shell: typeof Shell) => void) {
  vi.resetModules()
  const shell = await import("./shell")
  register?.(shell)
  const productRoute = createRoute({
    getParentRoute: () => shell.appLayoutRoute,
    path: "/produto",
    staticData: { access: { kind: "authenticated" } },
    component: () => <p>tela do produto</p>,
  })
  const router = createRouter({
    routeTree: shell.rootRoute.addChildren([
      shell.appLayoutRoute.addChildren([shell.inicioRoute, productRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient: {} as never },
  })
  render(<RouterProvider router={router} />)
  await screen.findByRole("main", {}, { timeout: 2000 }).catch(() => undefined)
}

function ProductLayout() {
  return (
    <div data-testid="product-shell">
      <Outlet />
    </div>
  )
}

describe("seams de layout e início", () => {
  beforeEach(() => {
    document.body.innerHTML = ""
  })

  it("sem registro, usa o AppLayout (<main>) e o HomePage do template", async () => {
    await mount("/inicio")

    expect(screen.getByRole("main")).toBeInTheDocument()
    expect(screen.queryByTestId("product-shell")).not.toBeInTheDocument()
    expect(screen.queryByText("início do produto")).not.toBeInTheDocument()
  })

  it("o layout registrado envolve o início e as rotas do produto", async () => {
    await mount("/inicio", (shell) => {
      shell.registerAppLayout(ProductLayout)
    })
    expect(screen.getByTestId("product-shell")).toBeInTheDocument()
    expect(screen.queryByRole("main")).not.toBeInTheDocument()

    document.body.innerHTML = ""
    await mount("/produto", (shell) => {
      shell.registerAppLayout(ProductLayout)
    })
    expect(screen.getByTestId("product-shell")).toContainElement(
      await screen.findByText("tela do produto")
    )
  })

  it("o início registrado substitui o stub, dentro do layout registrado", async () => {
    await mount("/inicio", (shell) => {
      shell.registerAppLayout(ProductLayout)
      shell.registerHomePage(() => <p>início do produto</p>)
    })

    expect(screen.getByTestId("product-shell")).toContainElement(
      await screen.findByText("início do produto")
    )
  })
})
