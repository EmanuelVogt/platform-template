import { z } from "zod"

const apiUrlSchema = z.url()

// Turbopack dobra `process.env.CHAVE` no valor do build (o placeholder do
// Dockerfile). Chave montada em runtime + `globalThis` impedem a dobra: o
// servidor lê o env do container. No cliente, `window.__ENV__` (/env.js) vence.
const SERVER_KEY = ["NEXT_PUBLIC", "API", "URL"].join("_")

function readApiUrl(): string {
  const raw =
    typeof window === "undefined"
      ? (globalThis as { process?: { env?: Record<string, string> } }).process
          ?.env?.[SERVER_KEY]
      : ((window as { __ENV__?: Record<string, string> }).__ENV__
          ?.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_URL)
  return apiUrlSchema.parse(raw === "" ? undefined : raw)
}

// Falha cedo no boot; `apiUrl` relê a cada acesso (não congela no módulo).
readApiUrl()

export const env = {
  get apiUrl() {
    return readApiUrl()
  },
}
