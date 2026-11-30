#!/bin/sh
# Entrypoint da imagem: escreve public/env.js a partir da NEXT_PUBLIC_API_URL do
# runtime (o layout o carrega antes da hidratação) e então entrega ao comando
# (`node apps/web/server.js`). ENV_JS_PATH existe só para o teste.
set -eu

target="${ENV_JS_PATH:-apps/web/public/env.js}"

if [ -z "${NEXT_PUBLIC_API_URL:-}" ]; then
  echo "docker-entrypoint: NEXT_PUBLIC_API_URL is required (API base URL, e.g. https://api.example.com)" >&2
  exit 1
fi

case "$NEXT_PUBLIC_API_URL" in
  *'
'*)
    echo "docker-entrypoint: NEXT_PUBLIC_API_URL must be a single line" >&2
    exit 1
    ;;
esac

escaped=$(printf '%s' "$NEXT_PUBLIC_API_URL" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
printf 'window.__ENV__ = {"NEXT_PUBLIC_API_URL":"%s"}\n' "$escaped" > "$target"

exec "$@"
