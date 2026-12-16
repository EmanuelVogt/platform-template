/* eslint-disable testing-library/no-node-access -- inspeciona a árvore de elementos React, não o DOM */
import { render, screen } from "@testing-library/react"
import Script from "next/script"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AppProviders } from "@/_app/providers/app-providers"

import { LastLocationTracker } from "./last-location-tracker"
import { ProductShell } from "./product-shell"
import RootLayout, { metadata, resolveLocale } from "./root-layout"

import type { ReactElement } from "react"

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}))

describe("RootLayout", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("compõe AppProviders e ProductShell até renderizar os children", () => {
    render(
      <RootLayout>
        <div>conteúdo da página</div>
      </RootLayout>
    )
    expect(screen.getByText("conteúdo da página")).toBeInTheDocument()
  })

  it("aninha html[lang=pt-BR] > body > AppProviders > ProductShell > LastLocationTracker + children", () => {
    const html = RootLayout({ children: <div>conteúdo</div> }) as ReactElement<{
      lang: string
      children: ReactElement
    }>
    expect(html.type).toBe("html")
    expect(html.props.lang).toBe("pt-BR")

    const body = html.props.children as ReactElement<{
      children: [ReactElement, ReactElement]
    }>
    expect(body.type).toBe("body")

    const [envScript, appProviders] = body.props.children as [
      ReactElement<{ src: string; strategy: string }>,
      ReactElement<{ children: ReactElement }>,
    ]
    expect(envScript.type).toBe(Script)
    expect(envScript.props.src).toBe("/env.js")
    expect(envScript.props.strategy).toBe("beforeInteractive")
    expect(appProviders.type).toBe(AppProviders)

    const productShell = appProviders.props.children as ReactElement<{
      children: [ReactElement, ReactElement]
    }>
    expect(productShell.type).toBe(ProductShell)

    const content = productShell.props.children
    expect(content[0].type).toBe(LastLocationTracker)
  })

  it("exporta metadata.icons apontando para o favicon servido por public/", () => {
    expect(metadata.icons).toEqual({ icon: "/favicon.ico" })
  })

  describe("NEXT_PUBLIC_APP_NAME / NEXT_PUBLIC_LOCALE", () => {
    it("sem as variáveis definidas, preserva o comportamento atual", () => {
      expect(metadata.title).toEqual({
        default: "Platform",
        template: "%s · Platform",
      })
      expect(resolveLocale()).toBe("pt-BR")
    })

    it("NEXT_PUBLIC_APP_NAME definido compõe o título default e o template", async () => {
      vi.stubEnv("NEXT_PUBLIC_APP_NAME", "Acme")
      vi.resetModules()
      const fresh = await import("./root-layout")
      expect(fresh.metadata.title).toEqual({
        default: "Acme",
        template: "%s · Acme",
      })
    })

    it("a prop lang (locale da rota) vence NEXT_PUBLIC_LOCALE", () => {
      vi.stubEnv("NEXT_PUBLIC_LOCALE", "en")
      const html = RootLayout({
        children: <div>conteúdo</div>,
        lang: "es",
      }) as ReactElement<{ lang: string }>
      expect(html.props.lang).toBe("es")
    })

    it("NEXT_PUBLIC_LOCALE definido sobrescreve resolveLocale e o html[lang]", () => {
      vi.stubEnv("NEXT_PUBLIC_LOCALE", "en")
      expect(resolveLocale()).toBe("en")
      const html = RootLayout({
        children: <div>conteúdo</div>,
      }) as ReactElement<{ lang: string }>
      expect(html.props.lang).toBe("en")
    })
  })
})
