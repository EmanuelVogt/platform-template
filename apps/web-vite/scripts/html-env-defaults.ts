import {
  DEFAULT_APP_NAME,
  DEFAULT_LOCALE,
} from "../src/shared/config/app-defaults.ts"

import type { Plugin } from "vite"

const DEFAULTS: Record<string, string> = {
  VITE_APP_NAME: DEFAULT_APP_NAME,
  VITE_LOCALE: DEFAULT_LOCALE,
}

/**
 * O Vite deixa `%VITE_X%` cru no `index.html` quando a variável não existe — é
 * o que acontece numa imagem Docker buildada sem os build args. Preenche o
 * nome e o locale ausentes (ou vazios) com os defaults do app.
 */
export function htmlEnvDefaults(): Plugin {
  let env: Record<string, unknown> = {}
  return {
    name: "html-env-defaults",
    configResolved(config) {
      env = config.env
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html.replace(
          /%(VITE_APP_NAME|VITE_LOCALE)%/g,
          (_, key: string) => {
            const value = env[key]
            return typeof value === "string" && value !== ""
              ? value
              : (DEFAULTS[key] ?? "")
          }
        )
      },
    },
  }
}
