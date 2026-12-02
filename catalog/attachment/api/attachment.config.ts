import { z } from "zod"

export const attachmentConfigSchema = z.object({
  ATTACHMENT_MAX_UPLOAD_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(5242880),
  ATTACHMENT_ACCESS_LOG_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .positive()
    .default(180),
  // 500 MB: teto do lote inteiro do perfil multi. Como o arquivo sobe em
  // fluxo pela API, um anexo sozinho pode ocupar o lote todo — por isso os
  // dois valores são iguais.
  ATTACHMENT_MULTI_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(524288000),
  ATTACHMENT_MULTI_MAX_TOTAL_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(524288000),
  // 2 GiB: teto de bytes pendentes (ainda não confirmados) por dono — cota
  // contra esgotar o storage com uploads nunca finalizados.
  ATTACHMENT_PENDING_QUOTA_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(2_147_483_648),
  // Uploads em voo, na instância — teto de memória/handles concorrentes.
  ATTACHMENT_MAX_CONCURRENT_UPLOADS: z.coerce
    .number()
    .int()
    .positive()
    .default(16),
})

export type AttachmentConfig = z.infer<typeof attachmentConfigSchema>
export const ATTACHMENT_CONFIG: unique symbol = Symbol("ATTACHMENT_CONFIG")

export function parseAttachmentConfig(
  source: NodeJS.ProcessEnv
): AttachmentConfig {
  const parsed = attachmentConfigSchema.safeParse(source)
  if (!parsed.success) {
    throw new Error(
      `Configuração do módulo attachment inválida:\n${parsed.error.message}`
    )
  }
  return parsed.data
}

export function loadAttachmentConfig(): AttachmentConfig {
  return parseAttachmentConfig(process.env)
}

const storageConfigSchema = z.object({
  STORAGE_ACCESS_KEY_ID: z.string().min(1),
  STORAGE_SECRET_ACCESS_KEY: z.string().min(1),
  STORAGE_BUCKET: z.string().min(1),
  STORAGE_ENDPOINT: z.url(),
  STORAGE_REGION: z.string().min(1),
  STORAGE_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(30_000),
  STORAGE_MAX_SOCKETS: z.coerce.number().int().positive().default(50),
})

export type StorageConfig = z.infer<typeof storageConfigSchema>

const STORAGE_PRESENCE_KEYS = [
  "STORAGE_ACCESS_KEY_ID",
  "STORAGE_SECRET_ACCESS_KEY",
  "STORAGE_BUCKET",
  "STORAGE_ENDPOINT",
  "STORAGE_REGION",
] as const

/** `null` sem nenhuma `STORAGE_*` (o boot segue, a 1ª chamada ao storage
 *  responde 503); uma só presente já exige o conjunto completo. */
export function parseStorageConfig(
  source: NodeJS.ProcessEnv
): StorageConfig | null {
  if (!STORAGE_PRESENCE_KEYS.some((key) => Boolean(source[key]))) {
    return null
  }
  const parsed = storageConfigSchema.safeParse(source)
  if (!parsed.success) {
    throw new Error(
      `Configuração de storage do módulo attachment inválida:\n${z.prettifyError(parsed.error)}`
    )
  }
  return parsed.data
}

export function loadStorageConfig(): StorageConfig | null {
  return parseStorageConfig(process.env)
}
