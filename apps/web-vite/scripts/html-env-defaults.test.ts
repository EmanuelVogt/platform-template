import { createServer } from "vite"
import { describe, expect, it } from "vitest"

import { htmlEnvDefaults } from "./html-env-defaults.ts"

const PAGE = '<html lang="%VITE_LOCALE%"><title>%VITE_APP_NAME%</title></html>'

async function transformPage(env: Record<string, string>) {
  const server = await createServer({
    configFile: false,
    envDir: false,
    plugins: [htmlEnvDefaults()],
    logLevel: "silent",
    appType: "custom",
    server: { middlewareMode: true },
  })
  try {
    Object.assign(server.config.env, env)
    return await server.transformIndexHtml("/index.html", PAGE)
  } finally {
    await server.close()
  }
}

describe("htmlEnvDefaults", () => {
  it("preenche nome e locale ausentes com os defaults do app", async () => {
    const html = await transformPage({})
    expect(html).toContain('lang="pt-BR"')
    expect(html).toContain("<title>Platform</title>")
  })

  it("trata variável vazia (ARG sem valor no Docker) como ausente", async () => {
    const html = await transformPage({ VITE_APP_NAME: "", VITE_LOCALE: "" })
    expect(html).toContain('lang="pt-BR"')
    expect(html).toContain("<title>Platform</title>")
  })

  it("preserva o valor configurado", async () => {
    const html = await transformPage({
      VITE_APP_NAME: "Acme",
      VITE_LOCALE: "en",
    })
    expect(html).toContain('lang="en"')
    expect(html).toContain("<title>Acme</title>")
  })
})
