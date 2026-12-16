import {
  isSensitiveKey,
  SENSITIVE_KEY_FRAGMENTS,
} from "../redaction/sensitive-keys"

// pino casa path por path, sem substring: cada variante de nome precisa de uma
// entrada literal aqui. redactValue não lê esta lista — casa por fragmento.
export const SENSITIVE_FIELDS = [
  "password",
  "token",
  "link",
  "creditCard",
  "email",
  "email_attempted",
  "emailAttempted",
  "cpf",
  "phone",
  "ip",
  "ip_address",
  "ipAddress",
  "user_agent",
  "userAgent",
  "authorization",
  "cookie",
  "set-cookie",
  "newPassword",
  "currentPassword",
  "newEmail",
  "pendingEmail",
  "passwordHash",
  "tokenHash",
  "cookieTokenHash",
]

/** Vocabulário canônico do kernel mais a PII que só o log precisa esconder. */
export const LOG_FRAGMENTS = [
  ...SENSITIVE_KEY_FRAGMENTS,
  "email",
  "cpf",
  "phone",
  "creditcard",
  "useragent",
  "user_agent",
  "set-cookie",
]

// Igualdade exata, não fragmento: `ip` como substring derrubaria `recipientId`,
// `description` e qualquer chave que apenas contenha as duas letras.
const LOG_EXACT = new Set(["ip", "ip_address", "ipaddress"])

// Só literais de objeto são recorridos: Error, Date, Buffer, req/res do Node
// seguem intactos para o serializer do pino (que lê as props não-enumeráveis).
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false
  }
  // `constructor === Object` também cobre o objeto do serializer de err do pino
  // (`Object.create({...})`), que um teste de protótipo estrito rejeitaria.
  return (
    Object.getPrototypeOf(value) === null ||
    (value as { constructor?: unknown }).constructor === Object
  )
}

/**
 * Redige PII/segredo em qualquer profundidade, por nome de chave. Existe além
 * do redact do pino porque o pino só cobre paths conhecidos e o corpo de
 * request/response tem forma arbitrária.
 */
export function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactValue)
  }
  if (isPlainObject(value)) {
    // for...in: o err do pino herda type/message/stack do protótipo.
    const keys: string[] = []
    for (const k in value) {
      keys.push(k)
    }
    return Object.fromEntries(
      keys.map((k) =>
        isSensitiveKey(k, LOG_FRAGMENTS) || LOG_EXACT.has(k.toLowerCase())
          ? [k, "[REDACTED]"]
          : [k, redactValue(value[k])]
      )
    )
  }
  return value
}

// pino não tem wildcard recursivo nem casa sem diferenciar maiúsculas: os paths
// abaixo são só a rede de baixo nível (5 níveis, nomes literais). A cobertura em
// QUALQUER profundidade e sem distinção de caixa vem de `logFormatters`, que
// passa todo objeto de log por `redactValue` antes de o pino serializar.
const DEPTH_PREFIXES = ["", "*.", "*.*.", "*.*.*.", "*.*.*.*.", "*.*.*.*.*."]

const fieldPaths = DEPTH_PREFIXES.flatMap((prefix) =>
  SENSITIVE_FIELDS.map((field) => `${prefix}${field}`)
)

export const redactConfig = {
  paths: ["req.headers.authorization", "req.headers.cookie", ...fieldPaths],
  censor: "[REDACTED]",
}

/** `formatters` do pino: redige cada linha em qualquer profundidade, case-insensitive. */
export const logFormatters = {
  log: (object: Record<string, unknown>): Record<string, unknown> =>
    redactValue(object) as Record<string, unknown>,
}
