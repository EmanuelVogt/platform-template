import { Readable } from "node:stream"

import { S3Client } from "@aws-sdk/client-s3"
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

import { StorageUnavailableError } from "../../domain/errors"

import { S3StorageAdapter } from "./s3-storage.adapter"

import type { StorageConfig } from "../../attachment.config"
import type * as AwsS3 from "@aws-sdk/client-s3"

// Boundary S3-compat: testing.md proíbe mock de banco, não de SaaS externo.
// Commands reais são necessários para o Upload do lib-storage montar o
// multipart; só `send` é stub.
vi.mock("@aws-sdk/client-s3", async () => {
  const actual = await vi.importActual<typeof AwsS3>("@aws-sdk/client-s3")
  return {
    ...actual,
    // Function expression, não arrow: o adapter chama `new S3Client(...)` e
    // uma arrow não é construtível.
    S3Client: vi.fn(function (config: AwsS3.S3ClientConfig) {
      const client = new actual.S3Client(config)
      const send = vi.fn()
      ;(client as unknown as { send: Mock }).send = send
      return client
    }),
  }
})

const cfg: StorageConfig = {
  STORAGE_ACCESS_KEY_ID: "key-id",
  STORAGE_SECRET_ACCESS_KEY: "secret",
  STORAGE_BUCKET: "bucket-test",
  STORAGE_ENDPOINT: "https://s3.example.com",
  STORAGE_REGION: "us-east-1",
  STORAGE_REQUEST_TIMEOUT_MS: 30_000,
  STORAGE_MAX_SOCKETS: 50,
}

function timeoutError(): Error {
  const error = new Error("timed out")
  error.name = "TimeoutError"
  return error
}

describe("S3StorageAdapter", () => {
  let adapter: S3StorageAdapter
  let sendMock: Mock
  const S3ClientMock = S3Client as unknown as Mock

  beforeEach(() => {
    S3ClientMock.mockClear()
    adapter = new S3StorageAdapter(cfg)
    const client = S3ClientMock.mock.results[0]?.value as { send: Mock }
    sendMock = client.send
  })

  it("configura o client com a região explícita da config (sem 'auto' hard-coded), path-style, credenciais, requestHandler com timeout/maxSockets", () => {
    expect(S3ClientMock).toHaveBeenCalledWith({
      region: cfg.STORAGE_REGION,
      endpoint: cfg.STORAGE_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: cfg.STORAGE_ACCESS_KEY_ID,
        secretAccessKey: cfg.STORAGE_SECRET_ACCESS_KEY,
      },
      requestHandler: {
        requestTimeout: cfg.STORAGE_REQUEST_TIMEOUT_MS,
        connectionTimeout: 5000,
        httpsAgent: expect.objectContaining({
          keepAlive: true,
          maxSockets: cfg.STORAGE_MAX_SOCKETS,
        }) as unknown,
      },
    })
  })

  it("put envia PutObjectCommand com bucket/key/body/contentType e abortSignal", async () => {
    sendMock.mockResolvedValue({})
    const body = Buffer.from("dados")

    await adapter.put("avatars/u1.png", body, "image/png")

    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({
      input: {
        Bucket: "bucket-test",
        Key: "avatars/u1.png",
        Body: body,
        ContentType: "image/png",
      },
    })
    expect(sendMock.mock.calls[0]?.[1]).toMatchObject({
      abortSignal: expect.any(AbortSignal) as unknown,
    })
  })

  it("put mapeia TimeoutError do SDK pra StorageUnavailableError (503)", async () => {
    sendMock.mockRejectedValue(timeoutError())

    await expect(
      adapter.put("k", Buffer.from("x"), "text/plain")
    ).rejects.toBeInstanceOf(StorageUnavailableError)
  })

  it("getStream retorna o Body do GetObjectCommand sem passar abortSignal", async () => {
    const fakeStream = { pipe: vi.fn() }
    sendMock.mockResolvedValue({ Body: fakeStream })

    const out = await adapter.getStream("k")

    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({
      input: { Bucket: "bucket-test", Key: "k" },
    })
    expect(sendMock.mock.calls[0]?.[1]).toBeUndefined()
    expect(out).toBe(fakeStream)
  })

  it("head mapeia contentType/sizeBytes/etag da resposta", async () => {
    sendMock.mockResolvedValue({
      ContentType: "image/png",
      ContentLength: 1234,
      ETag: '"abc"',
    })

    expect(await adapter.head("k")).toEqual({
      contentType: "image/png",
      sizeBytes: 1234,
      etag: "abc",
    })
    expect(sendMock.mock.calls[0]?.[1]).toMatchObject({
      abortSignal: expect.any(AbortSignal) as unknown,
    })
  })

  it("head aplica defaults quando a resposta omite os campos", async () => {
    sendMock.mockResolvedValue({})

    expect(await adapter.head("k")).toEqual({
      contentType: "application/octet-stream",
      sizeBytes: 0,
      etag: "",
    })
  })

  it("head retorna null só quando o S3 responde 404", async () => {
    sendMock.mockRejectedValue(
      Object.assign(new Error("NotFound"), {
        name: "NotFound",
        $metadata: { httpStatusCode: 404 },
      })
    )

    expect(await adapter.head("inexistente")).toBeNull()
  })

  it("head propaga 403 em vez de tratar como objeto inexistente", async () => {
    const forbidden = Object.assign(new Error("Forbidden"), {
      name: "Forbidden",
      $metadata: { httpStatusCode: 403 },
    })
    sendMock.mockRejectedValue(forbidden)

    await expect(adapter.head("k")).rejects.toBe(forbidden)
  })

  it("head mapeia 5xx pra StorageUnavailableError em vez de null", async () => {
    sendMock.mockRejectedValue(
      Object.assign(new Error("boom"), { $metadata: { httpStatusCode: 503 } })
    )

    await expect(adapter.head("k")).rejects.toBeInstanceOf(
      StorageUnavailableError
    )
  })

  it("head mapeia TimeoutError do SDK pra StorageUnavailableError em vez de null", async () => {
    sendMock.mockRejectedValue(timeoutError())

    await expect(adapter.head("k")).rejects.toBeInstanceOf(
      StorageUnavailableError
    )
  })

  it("delete envia DeleteObjectCommand com a key e abortSignal", async () => {
    sendMock.mockResolvedValue({})

    await adapter.delete("k")

    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({
      input: { Bucket: "bucket-test", Key: "k" },
    })
    expect(sendMock.mock.calls[0]?.[1]).toMatchObject({
      abortSignal: expect.any(AbortSignal) as unknown,
    })
  })

  it("delete mapeia AbortError do SDK pra StorageUnavailableError (503)", async () => {
    const error = new Error("aborted")
    error.name = "AbortError"
    sendMock.mockRejectedValue(error)

    await expect(adapter.delete("k")).rejects.toBeInstanceOf(
      StorageUnavailableError
    )
  })

  it("putStream repassa o stream ao bucket com a key e o contentType", async () => {
    sendMock.mockResolvedValue({ ETag: '"abc"' })
    const body = Readable.from([
      Buffer.from("primeiro"),
      Buffer.from("segundo"),
    ])

    await adapter.putStream("attachments/01J", body, "application/pdf")

    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({
      input: {
        Bucket: "bucket-test",
        Key: "attachments/01J",
        ContentType: "application/pdf",
      },
    })
  })

  it("putStream propaga a falha do stream de origem", async () => {
    sendMock.mockResolvedValue({ ETag: '"abc"' })
    const body = new Readable({
      read() {
        this.destroy(new Error("origem interrompida"))
      },
    })

    await expect(
      adapter.putStream("attachments/01J", body, "application/pdf")
    ).rejects.toThrow("origem interrompida")
  })

  describe("putStream com prazo de ociosidade", () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it("não corta upload mais longo que o timeout enquanto os bytes avançam", async () => {
      vi.useFakeTimers()
      sendMock.mockResolvedValue({ ETag: '"abc"' })
      const body = new Readable({ read: () => undefined })

      const done = adapter.putStream("k", body, "application/pdf")
      for (let i = 0; i < 4; i++) {
        await vi.advanceTimersByTimeAsync(20_000)
        body.push(Buffer.from("parte"))
      }
      body.push(null)

      await done
      expect(sendMock).toHaveBeenCalledTimes(1)
    })

    it("aborta quando nenhum byte chega dentro do timeout", async () => {
      vi.useFakeTimers()
      sendMock.mockResolvedValue({ ETag: '"abc"' })
      const body = new Readable({ read: () => undefined })
      body.push(Buffer.from("parte"))

      const done = adapter.putStream("k", body, "application/pdf")
      const settled = done.then(
        () => null,
        (error: unknown) => error
      )
      await vi.advanceTimersByTimeAsync(31_000)

      expect(await settled).toBeInstanceOf(StorageUnavailableError)
    })
  })
})
