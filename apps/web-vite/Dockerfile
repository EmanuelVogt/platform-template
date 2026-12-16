# syntax=docker/dockerfile:1.7
# Contexto de build = raiz do monorepo (Docker Context Path = .)
#
# Build estático Vite servido por nginx-unprivileged (non-root, porta 8080).
# VITE_APP_NAME e VITE_LOCALE são cozidos no build (Vite injeta em build-time) ->
# passar como build-arg; sem valor usam os defaults do app. A URL da API NÃO entra no
# build: o container exige VITE_API_URL no start e escreve /env.js (docker/40-runtime-env.sh).

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable
WORKDIR /app

# 1. Recorta o subgrafo do package "web"
FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2.9.15 prune web --docker

# 2. Install + build estático
FROM base AS builder
# ARG vira ENV: garante que o vite build leia as variáveis do process.env e que o
# BuildKit invalide o cache da layer quando mudarem (ARG solto, sem referência, pode
# dar cache-hit e cozinhar bundle sem a env).
ARG VITE_APP_NAME
ARG VITE_LOCALE
ENV VITE_APP_NAME=$VITE_APP_NAME \
    VITE_LOCALE=$VITE_LOCALE
COPY --from=pruner /app/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY --from=pruner /app/out/full/ .
# openapi.json mora na raiz, fora de qualquer package: turbo prune não inclui.
# O generate do @platform/api-client lê ../../openapi.json.
COPY openapi.json ./openapi.json
RUN pnpm turbo build --filter=web

# 3. Servidor estático non-root (porta 8080)
FROM nginxinc/nginx-unprivileged:1.27-alpine@sha256:65e3e85dbaed8ba248841d9d58a899b6197106c23cb0ff1a132b7bfe0547e4c0 AS runner
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
# env.js é reescrito no start pelo usuário do nginx (uid 101).
COPY --from=builder --chown=101:0 /app/apps/web/dist/env.js /usr/share/nginx/html/env.js
COPY --chmod=755 apps/web/docker/40-runtime-env.sh /docker-entrypoint.d/40-runtime-env.sh
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
