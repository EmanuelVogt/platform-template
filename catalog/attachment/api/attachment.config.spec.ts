import { describe, expect, it } from "vitest"

import {
  attachmentConfigSchema,
  parseAttachmentConfig,
  parseStorageConfig,
} from "./attachment.config"

const storage = {
  STORAGE_ACCESS_KEY_ID: "key",
  STORAGE_SECRET_ACCESS_KEY: "secret",
  STORAGE_BUCKET: "platform",
  STORAGE_ENDPOINT: "https://acc.s3.example.com",
  STORAGE_REGION: "us-east-1",
}

describe("attachment.config", () => {
  it("usa defaults", () => {
    const c = parseAttachmentConfig({})
    expect(c.ATTACHMENT_MAX_UPLOAD_BYTES).toBe(5242880)
    expect(c.ATTACHMENT_ACCESS_LOG_RETENTION_DAYS).toBe(180)
    expect(c.ATTACHMENT_MULTI_MAX_FILE_BYTES).toBe(524288000)
    expect(c.ATTACHMENT_MULTI_MAX_TOTAL_BYTES).toBe(524288000)
    expect(c.ATTACHMENT_PENDING_QUOTA_BYTES).toBe(2_147_483_648)
    expect(c.ATTACHMENT_MAX_CONCURRENT_UPLOADS).toBe(16)
  })

  it("coage valores de env", () => {
    expect(
      parseAttachmentConfig({ ATTACHMENT_MAX_UPLOAD_BYTES: "100" })
        .ATTACHMENT_MAX_UPLOAD_BYTES
    ).toBe(100)
    expect(
      parseAttachmentConfig({ ATTACHMENT_MULTI_MAX_FILE_BYTES: "2048" })
        .ATTACHMENT_MULTI_MAX_FILE_BYTES
    ).toBe(2048)
    expect(
      parseAttachmentConfig({ ATTACHMENT_PENDING_QUOTA_BYTES: "1000" })
        .ATTACHMENT_PENDING_QUOTA_BYTES
    ).toBe(1000)
    expect(
      parseAttachmentConfig({ ATTACHMENT_MAX_CONCURRENT_UPLOADS: "4" })
        .ATTACHMENT_MAX_CONCURRENT_UPLOADS
    ).toBe(4)
  })

  it("não conhece mais os envs antigos de feedback/report", () => {
    expect(attachmentConfigSchema.shape).not.toHaveProperty(
      "ATTACHMENT_FEEDBACK_MAX_FILE_BYTES"
    )
    expect(attachmentConfigSchema.shape).not.toHaveProperty(
      "ATTACHMENT_FEEDBACK_MAX_TOTAL_BYTES"
    )
    expect(attachmentConfigSchema.shape).not.toHaveProperty(
      "ATTACHMENT_REPORT_MAX_BYTES"
    )
  })
})

describe("parseStorageConfig", () => {
  it("parseia env válida", () => {
    expect(parseStorageConfig(storage)?.STORAGE_BUCKET).toBe("platform")
  })

  it("devolve null sem nenhuma var STORAGE_*", () => {
    expect(parseStorageConfig({})).toBeNull()
  })

  it("rejeita configuração parcial", () => {
    expect(() => parseStorageConfig({ STORAGE_BUCKET: "platform" })).toThrow(
      /Configuração de storage do módulo attachment inválida/
    )
  })

  it("rejeita endpoint não-URL", () => {
    expect(() =>
      parseStorageConfig({ ...storage, STORAGE_ENDPOINT: "x" })
    ).toThrow(/STORAGE_ENDPOINT/)
  })

  it("rejeita STORAGE_REGION faltando", () => {
    const { STORAGE_REGION: _STORAGE_REGION, ...rest } = storage
    expect(() => parseStorageConfig(rest)).toThrow(/STORAGE_REGION/)
  })

  it("aplica os defaults de timeout/sockets quando ausentes", () => {
    const cfg = parseStorageConfig(storage)
    expect(cfg?.STORAGE_REQUEST_TIMEOUT_MS).toBe(30_000)
    expect(cfg?.STORAGE_MAX_SOCKETS).toBe(50)
  })

  it("coage STORAGE_REQUEST_TIMEOUT_MS/STORAGE_MAX_SOCKETS de string pra number", () => {
    const cfg = parseStorageConfig({
      ...storage,
      STORAGE_REQUEST_TIMEOUT_MS: "45000",
      STORAGE_MAX_SOCKETS: "20",
    })
    expect(cfg?.STORAGE_REQUEST_TIMEOUT_MS).toBe(45_000)
    expect(cfg?.STORAGE_MAX_SOCKETS).toBe(20)
  })
})
