import { z } from "zod"

/** Variáveis de ambiente do front, validadas no boot — falha cedo se faltar. */
const envSchema = z.object({
  VITE_API_URL: z.string().min(1),
})

type RuntimeEnvWindow = {
  /** Escrito no start do container (`/env.js`); `{}` em dev. */
  __ENV__?: Record<string, string | undefined>
}

/** Runtime (`window.__ENV__`) vence o build-time (`import.meta.env`). */
const runtime =
  typeof window === "undefined"
    ? undefined
    : (window as RuntimeEnvWindow).__ENV__

export const env = envSchema.parse({ ...import.meta.env, ...runtime })
