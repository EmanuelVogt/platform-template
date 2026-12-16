import { z } from "zod"

import { webOriginSchema } from "../../shared/config/env"

// env var é sempre string; z.coerce.boolean trataria "false" como true. Este
// helper interpreta o literal corretamente.
const boolFromEnv = (def: "true" | "false") =>
  z
    .enum(["true", "false"])
    .default(def)
    .transform((v) => v === "true")

/** Sem default: a variável tem de ser declarada, e o Zod nomeia qual falta. */
const requiredBoolFromEnv = () =>
  z.enum(["true", "false"]).transform((v) => v === "true")

function sameHost(a: string, b: string): boolean {
  return new URL(a).hostname === new URL(b).hostname
}

/** Schema das env vars consumidas pelo módulo identity (auth). */
export const identityConfigSchema = z
  .object({
    NODE_ENV: z.string().optional(),
    // --- rede / cookie ---
    // Declarada uma única vez, no env do kernel: as duas fontes divergiam.
    WEB_ORIGIN: webOriginSchema,
    // Origin público da própria API. Só é exigida com COOKIE_SAMESITE=none, onde
    // o SPA precisa ler o cookie de CSRF — ver o refine de host abaixo.
    API_ORIGIN: z.url().optional(),
    // Prefixo dos nomes de cookie padrão. Cookies não isolam por porta: dois
    // produtos em localhost trocam `__Host-app_session`. Um produto novo
    // declara o próprio slug; sem a var, os nomes de hoje (`app`) valem.
    COOKIE_PREFIX: z
      .string()
      .regex(/^[a-z][a-z0-9-]*$/, "use kebab-case minúsculo")
      .default("app"),
    COOKIE_NAME: z.string().min(1).optional(),
    COOKIE_SECURE: boolFromEnv("true"),
    COOKIE_SAMESITE: z.enum(["lax", "none", "strict"]).default("lax"),
    DEVICE_COOKIE_NAME: z.string().min(1).optional(),
    // Sem prefixo __Host- (esse exige httpOnly e atrapalha a leitura por JS).
    CSRF_COOKIE_NAME: z.string().min(1).optional(),
    // 400d — teto de cookie persistente no Chrome.
    DEVICE_COOKIE_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(34560000),

    // --- sessão ---
    SESSION_IDLE_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(604800), // 7d
    SESSION_ABSOLUTE_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(2592000), // 30d
    SESSION_TOUCH_INTERVAL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(60),
    SESSION_REMEMBER_IDLE_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(2592000), // 30d
    SESSION_MAX_PER_USER: z.coerce.number().int().positive().default(20),

    // --- throttle de login (só falhas contam; o sucesso zera conta e IP+conta) ---
    // Teto por IP+conta e por IP: apertados. Teto global da conta (soma de todos
    // os IPs): folgado, para que um IP isolado não tranque o dono.
    LOGIN_ACCOUNT_IP_MAX_FAILURES: z.coerce
      .number()
      .int()
      .positive()
      .default(10),
    LOGIN_IP_MAX_FAILURES: z.coerce.number().int().positive().default(100),
    LOGIN_ACCOUNT_MAX_FAILURES: z.coerce.number().int().positive().default(100),
    LOGIN_ACCOUNT_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(900),

    // --- tokens ---
    RESET_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
    VERIFY_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
    ACCESS_LINK_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(604800), // 7 dias
    // TTL curto: conta fica inativa até confirmar; expirou → auto-revert pro e-mail antigo.
    EMAIL_CHANGE_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(3600), // 1h

    // --- cooldown anti-spam de e-mail (por conta, fluxos independentes) ---
    RESET_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(60),
    VERIFICATION_COOLDOWN_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(60),
    EMAIL_CHANGE_COOLDOWN_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(60),

    // --- argon2 (floors OWASP) ---
    ARGON_MEMORY_KIB: z.coerce.number().int().min(19456).default(65536),
    ARGON_TIME_COST: z.coerce.number().int().min(2).default(3),
    ARGON_PARALLELISM: z.coerce.number().int().min(1).default(1),
    ARGON_HASH_LENGTH: z.coerce.number().int().min(32).default(32),
    ARGON_SALT_LENGTH: z.coerce.number().int().min(16).default(16),
    // Teto de argon2 em voo: acima dele o pool do libuv trava o processo todo.
    PASSWORD_HASH_MAX_IN_FLIGHT: z.coerce.number().int().positive().default(8),

    // --- pepper + política de senha ---
    PASSWORD_PEPPER: z.string().min(32),
    PASSWORD_MIN_ZXCVBN_SCORE: z.coerce.number().int().min(0).max(4).default(3),

    // --- breach check (sem default — força decisão consciente) ---
    BREACH_CHECK_MODE: z.enum(["fail_open", "fail_closed"]),
    // Sem default: "esqueci de configurar" não pode virar "não checa vazamento".
    BREACH_CHECK_ENABLED: requiredBoolFromEnv(),

    // --- verificação / csrf / auditoria ---
    REQUIRE_EMAIL_VERIFICATION: boolFromEnv("false"),
    CSRF_SECRET: z.string().min(32).optional(),
    SECURITY_AUDIT_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .positive()
      .default(180),
  })
  // Nome explícito vence; sem ele, deriva do prefixo (default `app`).
  .transform((c) => ({
    ...c,
    COOKIE_NAME: c.COOKIE_NAME ?? `__Host-${c.COOKIE_PREFIX}_session`,
    DEVICE_COOKIE_NAME:
      c.DEVICE_COOKIE_NAME ?? `__Host-${c.COOKIE_PREFIX}_device`,
    CSRF_COOKIE_NAME: c.CSRF_COOKIE_NAME ?? `${c.COOKIE_PREFIX}_csrf`,
  }))
  .refine(
    (c) => c.SESSION_TOUCH_INTERVAL_SECONDS < c.SESSION_IDLE_TTL_SECONDS,
    {
      message:
        "SESSION_TOUCH_INTERVAL_SECONDS deve ser menor que SESSION_IDLE_TTL_SECONDS",
      path: ["SESSION_TOUCH_INTERVAL_SECONDS"],
    }
  )
  .refine(
    (c) => c.COOKIE_SAMESITE !== "none" || typeof c.CSRF_SECRET === "string",
    {
      message: "COOKIE_SAMESITE=none exige CSRF_SECRET definido",
      path: ["CSRF_SECRET"],
    }
  )
  // O cookie de CSRF é host-only (setCsrfCookie não define `domain`): com a API
  // em outro host o SPA nunca o lê, o header X-CSRF-Token nunca sai e toda
  // mutação autenticada leva 403. A configuração cai no boot, não em produção.
  .refine(
    (c) =>
      c.COOKIE_SAMESITE !== "none" ||
      (c.API_ORIGIN !== undefined && sameHost(c.API_ORIGIN, c.WEB_ORIGIN)),
    {
      message:
        "COOKIE_SAMESITE=none exige API_ORIGIN no mesmo host de WEB_ORIGIN: o cookie de CSRF é host-only e o SPA não o lê de outro host — sirva a API sob o host do front (proxy reverso) ou use COOKIE_SAMESITE=lax",
      path: ["API_ORIGIN"],
    }
  )
  // Prefixos __Host-/__Secure- só são aceitos pelo browser com Secure; sem isso
  // o cookie é descartado silenciosamente (quebra auth em dev sobre HTTP).
  .refine((c) => c.COOKIE_SECURE || !/^__(Host|Secure)-/.test(c.COOKIE_NAME), {
    message:
      "COOKIE_NAME com prefixo __Host-/__Secure- exige COOKIE_SECURE=true",
    path: ["COOKIE_SECURE"],
  })
  .refine(
    (c) => c.COOKIE_SECURE || !/^__(Host|Secure)-/.test(c.DEVICE_COOKIE_NAME),
    {
      message:
        "DEVICE_COOKIE_NAME com prefixo __Host-/__Secure- exige COOKIE_SECURE=true",
      path: ["COOKIE_SECURE"],
    }
  )

  // Sem Secure o browser descarta o cookie de SameSite=none; em produção o
  // cookie de sessão sem Secure trafega em claro.
  .refine(
    (c) =>
      c.COOKIE_SECURE ||
      (c.COOKIE_SAMESITE !== "none" && c.NODE_ENV !== "production"),
    {
      message:
        "COOKIE_SECURE=false só é aceito fora de produção e sem COOKIE_SAMESITE=none",
      path: ["COOKIE_SECURE"],
    }
  )
  // O mesmo valor nos dois HMAC/pepper: vazar um compromete o outro.
  .refine((c) => c.CSRF_SECRET !== c.PASSWORD_PEPPER, {
    message: "CSRF_SECRET deve ser diferente de PASSWORD_PEPPER",
    path: ["CSRF_SECRET"],
  })

  // O placeholder do .env.example em produção é segredo público.
  .refine(
    (c) =>
      c.NODE_ENV !== "production" ||
      ![c.PASSWORD_PEPPER, c.CSRF_SECRET].some((v) =>
        v?.startsWith("troque-por")
      ),
    {
      message:
        "PASSWORD_PEPPER/CSRF_SECRET ainda têm o placeholder do .env.example (troque-por…)",
      path: ["PASSWORD_PEPPER"],
    }
  )

export type IdentityConfig = z.infer<typeof identityConfigSchema>

/** Token DI da config do módulo identity. */
export const IDENTITY_CONFIG = Symbol("IDENTITY_CONFIG")

let cached: IdentityConfig | null = null

/** Parseia uma fonte de env (puro, sem cache) — usado por loadIdentityConfig e testes. */
export function parseIdentityConfig(source: NodeJS.ProcessEnv): IdentityConfig {
  const parsed = identityConfigSchema.safeParse(source)
  if (!parsed.success) {
    throw new Error(
      `Configuração do módulo identity inválida:\n${z.prettifyError(parsed.error)}`
    )
  }
  return parsed.data
}

/** Valida e memoiza a config a partir de process.env (fail-fast no boot). */
export function loadIdentityConfig(): IdentityConfig {
  if (!cached) {
    cached = parseIdentityConfig(process.env)
  }
  return cached
}
