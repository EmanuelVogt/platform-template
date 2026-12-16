import { Injectable, type OnModuleInit } from "@nestjs/common"

import { env } from "../../config/env"
import { type AppLogger, LoggerFactory } from "../logging/logger.factory"

/**
 * Aviso de boot: em produção com `TRUST_PROXY_HOPS=0` atrás de um proxy, todo
 * chamador aparece com o IP do proxy — um único bucket de rate-limit e um único
 * escopo anônimo de idempotência para todos.
 */
@Injectable()
export class TrustProxyCheck implements OnModuleInit {
  private readonly log: AppLogger

  constructor(loggerFactory: LoggerFactory) {
    this.log = loggerFactory.forModule("TrustProxyCheck")
  }

  onModuleInit(): void {
    const config = env()
    if (config.NODE_ENV === "production" && config.TRUST_PROXY_HOPS === 0) {
      this.log.warn("trust_proxy.hops_zero", {
        effect:
          "TRUST_PROXY_HOPS=0: atrás de um proxy todo chamador compartilha o mesmo IP (rate-limit e escopo anônimo de idempotência); ajuste ao número de proxies na frente da API",
      })
    }
  }
}
