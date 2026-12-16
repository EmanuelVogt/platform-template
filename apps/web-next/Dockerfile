# syntax=docker/dockerfile:1.7
# Contexto de build = raiz do monorepo (Docker Context Path = .)
#
# Servidor Next.js standalone (non-root, porta 3000).
# NEXT_PUBLIC_API_URL NÃO entra no build: o entrypoint a exige no start e escreve public/env.js.
# NEXT_PUBLIC_APP_NAME/LOCALE são cozidos no build -> build-arg.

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

# 2. Install + build standalone
FROM base AS builder
# ARG vira ENV: garante que o Next build leia as variáveis do process.env e que o
# BuildKit invalide o cache da layer quando mudarem (ARG solto, sem referência,
# pode dar cache-hit e cozinhar bundle sem a env).
ARG NEXT_PUBLIC_APP_NAME=Platform
ARG NEXT_PUBLIC_LOCALE=pt-BR
ENV NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME \
    NEXT_PUBLIC_LOCALE=$NEXT_PUBLIC_LOCALE
COPY --from=pruner /app/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY --from=pruner /app/out/full/ .
# openapi.json mora na raiz, fora de qualquer package: turbo prune não inclui.
# O generate do @platform/api-client lê ../../openapi.json.
COPY openapi.json ./openapi.json
# Placeholder só para o prerender não falhar na validação do env: o valor real vem de
# /env.js no runtime (window.__ENV__ no cliente, process.env no servidor) e o vence.
RUN NEXT_PUBLIC_API_URL=http://localhost:3000 pnpm turbo build --filter=web

# 3. Servidor Next.js standalone non-root (porta 3000)
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN addgroup -S nodejs && adduser -S nextjs -G nodejs
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public ./apps/web/public
COPY --chown=nextjs:nodejs --chmod=755 apps/web/docker-entrypoint.sh ./docker-entrypoint.sh
USER nextjs
EXPOSE 3000
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "apps/web/server.js"]
