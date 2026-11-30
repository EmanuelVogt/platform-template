import { z } from "zod"

const envSchema = z.object({
  NEXT_PUBLIC_API_URL: z.url(),
})

type RuntimeEnvWindow = {
  /** Escrito no start do container (`/env.js`); `{}` em dev. */
  __ENV__?: Record<string, string | undefined>
}

const API_URL_KEY = "NEXT_PUBLIC_API_URL"

/**
 * Cliente: `window.__ENV__` (runtime) vence o build-time. A leitura literal é a
 * única que o Next injeta no bundle (dev via `.env`). Servidor: chave dinâmica,
 * que o Next NÃO injeta, para ler o `process.env` do container em vez do build.
 */
function readApiUrl(): string | undefined {
  if (typeof window === "undefined") return process.env[API_URL_KEY]
  const runtime = (window as RuntimeEnvWindow).__ENV__?.[API_URL_KEY]
  return runtime === undefined || runtime === ""
    ? process.env.NEXT_PUBLIC_API_URL
    : runtime
}

const parsed = envSchema.parse({ [API_URL_KEY]: readApiUrl() })

export const env = {
  apiUrl: parsed.NEXT_PUBLIC_API_URL,
}
