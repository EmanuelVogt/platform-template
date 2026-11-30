#!/bin/sh
# Roda no start do container (nginx-unprivileged executa /docker-entrypoint.d/*.sh sob
# `set -e`): escreve o env.js que o index.html carrega antes do bundle, para a URL da
# API vir do runtime e não do build. ENV_JS_PATH existe só para o teste.
set -eu

target="${ENV_JS_PATH:-/usr/share/nginx/html/env.js}"

if [ -z "${VITE_API_URL:-}" ]; then
  echo "40-runtime-env: VITE_API_URL is required (API base URL, e.g. https://api.example.com)" >&2
  exit 1
fi

case "$VITE_API_URL" in
  *'
'*)
    echo "40-runtime-env: VITE_API_URL must be a single line" >&2
    exit 1
    ;;
esac

escaped=$(printf '%s' "$VITE_API_URL" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
printf 'window.__ENV__ = {"VITE_API_URL":"%s"}\n' "$escaped" > "$target"
