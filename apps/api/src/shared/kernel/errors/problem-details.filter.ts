import { performance } from "node:perf_hooks"

import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
} from "@nestjs/common"
import { ZodValidationException } from "nestjs-zod"

import { env } from "../../config/env"
import { RequestContext } from "../context/request-context"
import { messagePackFor } from "../i18n/message-pack"
import { type AppLogger, LoggerFactory } from "../logging/logger.factory"

import { DomainError } from "./domain.error"
import { problemType } from "./problem-type"

import type { Request, Response } from "express"

type ProblemDetails = {
  type: string
  title: string
  status: number
  detail?: string
  instance: string
  correlationId: string | null
  errors?: unknown
} & Record<string, unknown>

function asTitle(value: unknown, fallback: string): string {
  if (typeof value === "string") {
    return value
  }
  if (Array.isArray(value)) {
    return value.join(", ")
  }
  return fallback
}

// getZodError() é tipado como `unknown` no nestjs-zod v5; extrai issues com guard.
function extractIssues(zodError: unknown): unknown {
  if (
    zodError !== null &&
    typeof zodError === "object" &&
    "issues" in zodError
  ) {
    return zodError.issues
  }
  return undefined
}

// Erro de parser do Express (body-parser: 413, 415, charset inválido) não é uma
// HttpException do Nest: é um http-errors com `statusCode` numérico e `expose`.
// `expose` só é true para 4xx, e a mensagem pode ecoar a entrada — por isso o
// título é fixo e o status é o único dado que vem do erro.
function clientErrorStatus(exception: unknown): number | null {
  if (typeof exception !== "object" || exception === null) {
    return null
  }
  const { statusCode, expose } = exception as {
    statusCode?: unknown
    expose?: unknown
  }
  return expose === true &&
    typeof statusCode === "number" &&
    Number.isInteger(statusCode) &&
    statusCode >= 400 &&
    statusCode < 500
    ? statusCode
    : null
}

export function toProblem(
  exception: unknown,
  instance: string,
  correlationId: string | null
): ProblemDetails {
  const messages = messagePackFor(env().DEFAULT_LOCALE)
  if (exception instanceof DomainError) {
    return {
      ...(exception.extensions ?? {}),
      type: exception.type,
      title: exception.title,
      status: exception.status,
      detail: exception.message,
      instance,
      correlationId,
    }
  }
  if (exception instanceof ZodValidationException) {
    return {
      type: problemType("validation"),
      title: messages.validationTitle,
      status: 400,
      detail: messages.validationDetail,
      instance,
      correlationId,
      errors: extractIssues(exception.getZodError()),
    }
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus()
    const response = exception.getResponse()
    // 404 e 5xx têm título fixo: a mensagem padrão do Nest para rota inexistente
    // ecoa o caminho e a query ("Cannot GET /x?token=..."), e a de um 5xx é
    // texto interno que não deve sair.
    let title: string
    if (status === 404) {
      title = messages.notFoundTitle
    } else if (status >= 500) {
      title = messages.internalTitle
    } else {
      title =
        typeof response === "string"
          ? response
          : asTitle(
              (response as { message?: unknown }).message,
              exception.message
            )
    }
    return {
      type: problemType(`http/${status}`),
      title,
      status,
      instance,
      correlationId,
    }
  }
  const rejectedStatus = clientErrorStatus(exception)
  if (rejectedStatus !== null) {
    return {
      type: problemType(`http/${rejectedStatus}`),
      title: messages.requestRejectedTitle,
      status: rejectedStatus,
      instance,
      correlationId,
    }
  }
  return {
    type: problemType("internal"),
    title: messages.internalTitle,
    status: 500,
    instance,
    correlationId,
  }
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly log: AppLogger

  constructor(
    loggerFactory: LoggerFactory,
    private readonly ctx: RequestContext
  ) {
    this.log = loggerFactory.forModule("ExceptionFilter")
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp()
    const req = http.getRequest<Request>()
    const res = http.getResponse<Response>()
    const correlationId = this.ctx.tryGet()?.correlationId ?? null
    // Sem query string: evita ecoar PII/token (?token=, ?email=) na resposta.
    const queryStart = req.originalUrl.indexOf("?")
    const instance =
      queryStart === -1 ? req.originalUrl : req.originalUrl.slice(0, queryStart)
    const problem = toProblem(exception, instance, correlationId)

    if (problem.status >= 500) {
      this.log.error("unhandled_exception", { err: exception })
    }
    this.logAccess(req, instance, problem.status)

    // Resposta já em curso (stream parcial, erro depois do primeiro byte): não há
    // como reescrever status/corpo, e tentar derrubaria o processo com
    // ERR_HTTP_HEADERS_SENT.
    if (res.headersSent) {
      return
    }

    if (problem.status === 429 || problem.status === 503) {
      // Retry-After de qualquer 429 ou 503: DomainError que preenche o campo
      // opcional da base (RateLimitedError, PoolSaturatedError) OU HttpException
      // do throttler; fallback 60s.
      let retryAfter = 60
      if (
        exception instanceof DomainError &&
        typeof exception.retryAfterSeconds === "number"
      ) {
        retryAfter = exception.retryAfterSeconds
      } else if (exception instanceof HttpException) {
        const body = exception.getResponse()
        if (typeof body === "object" && "retryAfter" in body) {
          const value = body.retryAfter
          if (typeof value === "number") {
            retryAfter = value
          }
        }
      }
      res.header("Retry-After", String(retryAfter))
    }

    res.status(problem.status).type("application/problem+json").json(problem)
  }

  /**
   * Linha de acesso das respostas que não passam pelo LogInterceptor (guard,
   * 404, erro de parse) e dono do log de toda resposta de erro. 4xx é erro do
   * cliente: `warn`, sem stack. 5xx já tem o stack em `unhandled_exception`.
   */
  private logAccess(req: Request, url: string, status: number): void {
    const startedAt = this.ctx.tryGet()?.startedAt
    const fields = {
      method: req.method,
      url,
      status,
      ...(startedAt === undefined
        ? {}
        : { durationMs: Math.round(performance.now() - startedAt) }),
    }
    if (status >= 500) {
      this.log.error("http", fields)
    } else {
      this.log.warn("http", fields)
    }
  }
}
