import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from "@nestjs/common"

import { env } from "../../config/env"
import {
  type AppLogger,
  LoggerFactory,
} from "../../kernel/logging/logger.factory"

import { createRedis, REDIS_CLIENT } from "./redis.provider"

import type Redis from "ioredis"

@Injectable()
export class RedisConnection implements OnModuleInit, OnApplicationShutdown {
  private readonly log: AppLogger

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    loggerFactory: LoggerFactory
  ) {
    this.log = loggerFactory.forModule("RedisConnection")
  }

  onModuleInit(): void {
    if (this.redis === null) {
      if (env().NODE_ENV === "production") {
        this.log.warn("redis.not_configured", {
          effect:
            "sem REDIS_URL, rate-limit e pub/sub valem só nesta instância",
        })
      }
      return
    }
    // ioredis emite 'error' em falha de conexão/reconexão. Nível warn (não
    // error): o rate-limiter cai para a janela local — Redis fora é degradação
    // tolerada. Loga só err.message (sem URL/credencial).
    this.redis.on("error", (err: Error) => {
      this.log.warn("redis.client_error", { err: err.message })
    })
    // Conecta já no boot: com lazyConnect + sem offline queue, o primeiro
    // comando depois do deploy seria rejeitado (e emitiria um par falso
    // degraded/recovered). Falha aqui cai no handler 'error' acima.
    this.redis.connect().catch(() => undefined)
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.redis === null) {
      return
    }
    try {
      await this.redis.quit()
    } catch {
      // quit() rejeita se o socket ainda não completou o handshake — com
      // enableOfflineQueue: false o QUIT não enfileira (ex.: export de OpenAPI,
      // que fecha o app logo após o boot). Sem conexão não há o que encerrar
      // graciosamente: disconnect() fecha o socket e é o suficiente.
      this.redis.disconnect()
    }
  }
}

@Global()
@Module({
  providers: [
    { provide: REDIS_CLIENT, useFactory: createRedis },
    RedisConnection,
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}
