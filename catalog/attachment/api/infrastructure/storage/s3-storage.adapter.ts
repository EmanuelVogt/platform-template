import https from "node:https"
import { Transform, pipeline } from "node:stream"

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { Upload } from "@aws-sdk/lib-storage"

import { StorageUnavailableError } from "../../domain/errors"

import type { StorageConfig } from "../../attachment.config"
import type { ObjectStoragePort } from "../../domain/ports/object-storage.port"
import type { Readable } from "node:stream"

/** Rejeita SDK `TimeoutError`/`AbortError` como indisponibilidade do storage. */
function mapStorageError(error: unknown): never {
  const name = error instanceof Error ? error.name : undefined
  if (name === "TimeoutError" || name === "AbortError") {
    throw new StorageUnavailableError()
  }
  throw error
}

function httpStatus(error: unknown): number | undefined {
  const status = (error as { $metadata?: { httpStatusCode?: number } })
    .$metadata?.httpStatusCode
  return typeof status === "number" ? status : undefined
}

/** Adapter S3-compat genérico (AWS S3, R2 e equivalentes). */
export class S3StorageAdapter implements ObjectStoragePort {
  private readonly client: S3Client
  private readonly bucket: string
  private readonly requestTimeoutMs: number

  constructor(cfg: StorageConfig) {
    this.requestTimeoutMs = cfg.STORAGE_REQUEST_TIMEOUT_MS
    this.client = new S3Client({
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
        httpsAgent: new https.Agent({
          keepAlive: true,
          maxSockets: cfg.STORAGE_MAX_SOCKETS,
        }),
      },
    })
    this.bucket = cfg.STORAGE_BUCKET
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
        { abortSignal: AbortSignal.timeout(this.requestTimeoutMs) }
      )
    } catch (error) {
      mapStorageError(error)
    }
  }

  // Sem abortSignal: o corpo pode levar mais que STORAGE_REQUEST_TIMEOUT_MS pra
  // ser consumido pelo cliente HTTP do download — cortar aqui truncaria um
  // download lento e legítimo. O `requestTimeout` do handler já cobre um peer
  // travado antes do primeiro byte.
  async getStream(key: string): Promise<NodeJS.ReadableStream> {
    const out = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key })
    )
    return out.Body as NodeJS.ReadableStream
  }

  async head(
    key: string
  ): Promise<{ contentType: string; sizeBytes: number; etag: string } | null> {
    try {
      const out = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: AbortSignal.timeout(this.requestTimeoutMs) }
      )
      return {
        contentType: out.ContentType ?? "application/octet-stream",
        sizeBytes: out.ContentLength ?? 0,
        etag: (out.ETag ?? "").replaceAll('"', ""),
      }
    } catch (error) {
      // Só 404 é "objeto inexistente": 403 (credencial/política) e 5xx
      // reportados como null virariam "upload não encontrado" para o chamador.
      if (httpStatus(error) === 404) {
        return null
      }
      const status = httpStatus(error)
      if (status !== undefined && status >= 500) {
        throw new StorageUnavailableError()
      }
      mapStorageError(error)
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: AbortSignal.timeout(this.requestTimeoutMs) }
      )
    } catch (error) {
      mapStorageError(error)
    }
  }

  async putStream(
    key: string,
    body: Readable,
    contentType: string
  ): Promise<void> {
    // Prazo de ociosidade, não total: um upload grande e saudável leva mais que
    // STORAGE_REQUEST_TIMEOUT_MS; só some o prazo quando nenhum byte avança.
    const controller = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const arm = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        controller.abort()
      }, this.requestTimeoutMs)
    }
    const progress = new Transform({
      transform(chunk, _encoding, callback): void {
        arm()
        callback(null, chunk)
      },
    })
    pipeline(body, progress, () => undefined)
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: progress,
        ContentType: contentType,
      },
      // Parte de 8 MB com 2 em voo: memória do processo fica constante mesmo
      // num lote de centenas de MB. O lib-storage aborta o multipart sozinho
      // quando o stream de origem falha.
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      abortController: controller,
    })
    upload.on("httpUploadProgress", arm)
    arm()
    try {
      await upload.done()
    } catch (error) {
      mapStorageError(error)
    } finally {
      clearTimeout(timer)
      progress.destroy()
    }
  }
}
