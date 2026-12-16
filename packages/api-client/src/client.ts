import axios, {
  type AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from "axios"

/** Subset de AxiosRequestConfig consumido pelos hooks gerados pelo Kubb. */
export type RequestConfig<TData = unknown> = {
  baseURL?: string
  url?: string
  method?: "GET" | "PUT" | "PATCH" | "POST" | "DELETE" | "OPTIONS" | "HEAD"
  params?: unknown
  data?: TData | FormData
  responseType?:
    | "arraybuffer"
    | "blob"
    | "document"
    | "json"
    | "text"
    | "stream"
  signal?: AbortSignal
  headers?: AxiosRequestConfig["headers"]
  onUploadProgress?: (event: { loaded: number; total?: number }) => void
}

/** Subset de AxiosResponse devolvido aos hooks (que acessam `.data`). */
export type ResponseConfig<TData = unknown> = {
  data: TData
  status: number
  statusText: string
  headers: AxiosResponse["headers"]
}

export type ResponseErrorConfig<TError = unknown> = AxiosError<TError>

function toQueryValue(value: unknown): string {
  if (typeof value === "string") return value
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value)
  }
  if (value instanceof Date) return value.toISOString()
  return JSON.stringify(value)
}

// Array em query = chave repetida (`ids=a&ids=b`), NUNCA o default do axios
// (`ids[]=a`): o query parser "simple" do Express não junta colchetes e o DTO
// recebe undefined — filtro vira no-op silencioso.
function serializeParams(params: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) search.append(key, toQueryValue(item))
    } else {
      search.append(key, toQueryValue(value))
    }
  }
  return search.toString()
}

/** Instância axios compartilhada pelos hooks. credentials sempre incluídos (spec §0.6). */
export const instance: AxiosInstance = axios.create({
  withCredentials: true,
  paramsSerializer: { serialize: serializeParams },
})

const MUTATING_METHODS = new Set(["post", "put", "patch", "delete"])

const DEFAULT_CSRF_COOKIE_NAME = "app_csrf"

let csrfCookieName = DEFAULT_CSRF_COOKIE_NAME

/** Lê o cookie de CSRF (legível por JS, emitido no login e no GET /auth/session
 *  sob SameSite=None). Sob SameSite=Lax/Strict o cookie não existe. */
function readCsrfToken(): string | null {
  if (typeof document === "undefined") return null
  for (const pair of document.cookie.split(";")) {
    const separator = pair.indexOf("=")
    if (separator < 0) continue
    if (pair.slice(0, separator).trim() !== csrfCookieName) continue
    return decodeURIComponent(pair.slice(separator + 1))
  }
  return null
}

// Double-submit do CsrfGuard: reflete o cookie de CSRF em X-CSRF-Token em toda
// mutação. Sob SameSite=Lax (dev) o cookie não existe → header omitido →
// guard ignora. O transporte cuida dos headers (X-CSRF-Token, Idempotency-Key) —
// não são parâmetro por operação.
instance.interceptors.request.use((config) => {
  const method = config.method?.toLowerCase()
  if (method !== undefined && MUTATING_METHODS.has(method)) {
    const token = readCsrfToken()
    if (token !== null) {
      config.headers.set("X-CSRF-Token", token)
    }
    // Uma chave por tentativa de mutação: a API só deduplica as rotas
    // `@Idempotent` e ignora a chave nas demais. Quem já passou a sua (retry
    // do próprio chamador reusando a chave) não é sobrescrito.
    if (
      !config.headers.has("Idempotency-Key") &&
      typeof globalThis.crypto?.randomUUID === "function"
    ) {
      config.headers.set("Idempotency-Key", globalThis.crypto.randomUUID())
    }
  }
  return config
})

let lastErrorCorrelationId: string | null = null

/** correlationId (RFC 7807) da última resposta de erro da API — consumido pelo
 *  formulário de feedback para amarrar o relato ao log do erro. */
export function getLastErrorCorrelationId(): string | null {
  return lastErrorCorrelationId
}

instance.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error)) {
      const data: unknown = error.response?.data
      if (
        typeof data === "object" &&
        data !== null &&
        "correlationId" in data &&
        typeof data.correlationId === "string"
      ) {
        lastErrorCorrelationId = data.correlationId
      }
    }
    throw error
  }
)

let onUnauthorizedHandler: ConfigureClientOptions["onUnauthorized"]

instance.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      onUnauthorizedHandler?.({ url: error.config?.url })
    }
    throw error
  }
)

export type ConfigureClientOptions = {
  baseURL: string
  /** Chamado em todo 401. Recebe a `url` da request que falhou para o caller
   *  decidir a política (ex.: ignorar o 401 do próprio probe de sessão). */
  onUnauthorized?: (context: { url?: string }) => void
  /** Nome do cookie de CSRF que o double-submit reflete em `X-CSRF-Token`.
   *  Default `app_csrf`; o produto que renomeia o cookie na API passa o nome
   *  aqui, senão o header sai vazio e toda mutação leva 403. */
  csrfCookieName?: string
}

/**
 * Configura o client em runtime (chamado no bootstrap do front).
 * Define a baseURL e o callback de 401 (limpa cache/redireciona).
 */
export function configureClient(options: ConfigureClientOptions): void {
  instance.defaults.baseURL = options.baseURL
  csrfCookieName = options.csrfCookieName ?? DEFAULT_CSRF_COOKIE_NAME
  onUnauthorizedHandler = options.onUnauthorized
}

/**
 * Adapter consumido pelos hooks gerados pelo Kubb: dispara a request via axios
 * e devolve o response (o hook lê `.data`).
 */
const client = async <TData, _TError = unknown, TVariables = unknown>(
  config: RequestConfig<TVariables>
): Promise<ResponseConfig<TData>> => {
  const response = await instance.request<TData>(config as AxiosRequestConfig)
  return {
    data: response.data,
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  }
}

export { client }
export default client
