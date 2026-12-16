import pino from "pino"

import { sanitizeError } from "../errors/sanitize-error"

import { redactValue } from "./log.redact"

// O err serializado é objeto plano com as props do erro (response.config.headers
// de cliente HTTP, por exemplo): passa pelo redactValue para esconder segredo em
// qualquer profundidade. DrizzleQueryError é desembrulhado antes — o SQL e os
// parâmetros ligados nunca chegam à linha de log.
export const logSerializers: Record<string, pino.SerializerFn> = {
  err: (err: unknown) =>
    redactValue(pino.stdSerializers.err(sanitizeError(err) as Error)),
  req: pino.stdSerializers.req,
  res: pino.stdSerializers.res,
}
