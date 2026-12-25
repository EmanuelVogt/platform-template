import { render, screen } from "@testing-library/react"
import Script from "next/script"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AppProviders } from "@/_app/providers/app-providers"

import { LastLocationTracker } from "./last-location-tracker"
import { ProductShell } from "./product-shell"
import RootLayout, { metadata, resolveLocale } from "./root-layout"

import type { ReactElement } from "react"

// Espalha o módulo real: um provider que o produto registra pelo seam de locale pode chamar
// outro hook daqui.
vi.mock("next/navigation", async (importActual) => ({
  ...(await importActual<object>()),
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
    const html = RootLayout({ children: <div>conteúdo</div> })
    expect(html.type).toBe("html")
    const { lang, children: body } = html.props as {
      lang: string
      children: ReactElement
    }
    expect(lang).toBe("pt-BR")
    expect(body.type).toBe("body")

    const { children: bodyChildren } = body.props as {
      children: [ReactElement, ReactElement]
    }
    const [envScript, appProviders] = bodyChildren
    expect(envScript.type).toBe(Script)
    const { src, strategy } = envScript.props as {
      src: string
      strategy: string
    }
    expect(src).toBe("/env.js")
    expect(strategy).toBe("beforeInteractive")
    expect(appProviders.type).toBe(AppProviders)

    const { children: productShell } = appProviders.props as {
      children: ReactElement
    }
    expect(productShell.type).toBe(ProductShell)

    const { children: content } = productShell.props as {
      children: [ReactElement, ReactElement]
    }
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
      const { lang } = RootLayout({ children: <div>conteúdo</div> }).props as {
        lang: string
      }
      expect(lang).toBe("en")
    })
  })
})
