import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = path.join(fileURLToPath(import.meta.url), "../../../..")

// Arquivos agnósticos de framework que existem nos dois apps (um filho recebe só
// um deles): devem permanecer byte a byte iguais. Par com caminho diferente:
// [vite, next].
const SAME_PATH = [
  "public/env.js",
  "public/favicon.ico",
  "src/shared/config/route-access.types.ts",
  "src/shared/lib/auth-redirect.ts",
  "src/shared/lib/auth-redirect.test.ts",
  "src/shared/lib/last-location.ts",
  "src/shared/lib/problem-details.ts",
  "src/shared/lib/problem-details.test.ts",
  "src/shared/store/auth.store.ts",
  "src/shared/store/auth.store.test.ts",
  "src/shared/test/create-query-wrapper.tsx",
  "src/shared/test/create-query-wrapper.test.tsx",
  "src/shared/test/design-catalog.spec.ts",
  "src/shared/test/design-docs.test.ts",
  "src/shared/test/component-doc.test.ts",
  "src/shared/test/msw-server.ts",
  "src/shared/test/preview-parameters.test.ts",
  "src/shared/test/render-with-providers.tsx",
  "src/shared/test/reset-auth-state.ts",
  "src/shared/test/reset-auth-state.test.ts",
  "src/shared/test/use-msw-server.ts",
  "src/shared/test/use-msw-server.test.ts",
  ".storybook/component-doc.ts",
  ".storybook/component-docs-page.tsx",
  ".storybook/design-docs.ts",
  ".storybook/design-system-docs.tsx",
  ".storybook/design-system.mdx",
  ".storybook/manager.ts",
  ".storybook/manager.product.ts",
  ".storybook/preview-parameters.ts",
  ".storybook/public/mockServiceWorker.js",
].map((file) => [file, file])

const MOVED = [
  ["src/app/config/zod-locale.ts", "src/_app/config/zod-locale.ts"],
  ["src/app/config/zod-locale.test.ts", "src/_app/config/zod-locale.test.ts"],
  ["src/app/config/api-client.ts", "src/_app/config/api-client.ts"],
  ["src/app/config/api-client.test.ts", "src/_app/config/api-client.test.ts"],
  ["src/app/query-client.ts", "src/_app/config/query-client.ts"],
  ["src/app/query-client.test.ts", "src/_app/config/query-client.test.ts"],
]

for (const [vite, next] of [...SAME_PATH, ...MOVED]) {
  test(`web-vite e web-next mantêm ${vite} idêntico`, () => {
    const a = readFileSync(path.join(ROOT, "apps/web-vite", vite))
    const b = readFileSync(path.join(ROOT, "apps/web-next", next))
    assert.ok(a.equals(b), `${vite} (vite) divergiu de ${next} (next)`)
  })
}
