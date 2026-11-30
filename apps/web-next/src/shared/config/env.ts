import { z } from "zod"

const envSchema = z.object({
  NEXT_PUBLIC_API_URL: z.url(),
})

type RuntimeEnvWindow = {
  /** Escrito no start do container (`/env.js`); `{}` em dev. */
  __ENV__?: Record<string, string | undefined>
}

const API_URL_KEY = "NEXT_PUBLIC_API_URL"

// O Turbopack propaga constantes e dobra `process.env[CHAVE_CONSTANTE]` no valor
// do build (o placeholder do Dockerfile). Chave montada em runtime e `globalThis`
// o impedem: o servidor lê o env do container. Só o ramo do servidor toca em
// `globalThis.process` (não existe no browser).
const serverKey = () => ["NEXT_PUBLIC", "API", "URL"].join("_")

function readServerApiUrl(): string | undefined {
  return (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.[serverKey()]
}

/**
 * Cliente: `window.__ENV__` (runtime) vence o build-time. A leitura literal é a
 * única que o Next injeta no bundle (dev via `.env`). Servidor: lê o env do
 * container a cada acesso, nunca o placeholder do build.
 */
function readApiUrl(): string {
  const raw =
    typeof window === "undefined"
      ? readServerApiUrl()
      : ((window as RuntimeEnvWindow).__ENV__?.[API_URL_KEY] ??
        process.env.NEXT_PUBLIC_API_URL)
  return envSchema.parse({ [API_URL_KEY]: raw === "" ? undefined : raw })
    .NEXT_PUBLIC_API_URL
}

// Falha cedo no boot; `apiUrl` relê a cada acesso (não congela no módulo).
readApiUrl()

export const env = {
  get apiUrl() {
    return readApiUrl()
  },
}
