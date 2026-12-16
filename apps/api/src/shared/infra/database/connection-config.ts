import { env, type Env } from "../../config/env"

import type { ClientConfig, PoolConfig } from "pg"

const APPLICATION_NAME = "api"

const CLIENT_QUERY_TIMEOUT_MARGIN_MS = 5000

// Sem teto no servidor (0), sem teto no cliente; senão o servidor cancela antes.
function clientQueryTimeout(statementTimeoutMs: number): number {
  return statementTimeoutMs === 0
    ? 0
    : statementTimeoutMs + CLIENT_QUERY_TIMEOUT_MARGIN_MS
}

/** Derivação única de `env()`: pool e clients dedicados não podem divergir. */
export function baseConnectionConfig(config: Env = env()): ClientConfig {
  return {
    connectionString: config.DATABASE_URL,
    statement_timeout: config.DATABASE_STATEMENT_TIMEOUT_MS,
    // Rede cliente-lado: socket morto não pendura query nem connect de client
    // dedicado (o statement_timeout do servidor não cobre rede partida).
    query_timeout: clientQueryTimeout(config.DATABASE_STATEMENT_TIMEOUT_MS),
    connectionTimeoutMillis: config.DATABASE_CONNECTION_TIMEOUT_MS,
    keepAlive: true,
    idle_in_transaction_session_timeout: config.DATABASE_IDLE_IN_TX_TIMEOUT_MS,
    application_name: APPLICATION_NAME,
    ssl:
      config.DATABASE_SSL === "require"
        ? {
            rejectUnauthorized: true,
            ...(config.DATABASE_SSL_CA && { ca: config.DATABASE_SSL_CA }),
          }
        : false,
  }
}

export function poolConfig(config: Env = env()): PoolConfig {
  return {
    ...baseConnectionConfig(config),
    max: config.DATABASE_POOL_MAX,
    idleTimeoutMillis: config.DATABASE_IDLE_TIMEOUT_MS,
  }
}

export function dedicatedApplicationName(purpose: string): string {
  return `${APPLICATION_NAME}:${purpose}`
}

export function dedicatedConfig(
  purpose: string,
  config: Env = env()
): ClientConfig {
  return {
    ...baseConnectionConfig(config),
    application_name: dedicatedApplicationName(purpose),
  }
}

/**
 * Config do migrator (pool + client do lock): `statement_timeout` próprio, não o
 * do app — migração longa não pode morrer pelo teto de query das requisições.
 */
export function migrationConfig(
  purpose: string,
  config: Env = env()
): ClientConfig {
  return {
    ...dedicatedConfig(purpose, config),
    statement_timeout: config.DATABASE_MIGRATION_STATEMENT_TIMEOUT_MS,
    query_timeout: clientQueryTimeout(
      config.DATABASE_MIGRATION_STATEMENT_TIMEOUT_MS
    ),
  }
}
