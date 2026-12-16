import fsdConfig from "@workspace/eslint-config/fsd"
import config from "@workspace/eslint-config/react"
import { vitestConfig } from "@workspace/eslint-config/vitest"

export default [
  {
    ignores: [
      "dist",
      "node_modules",
      ".turbo",
      "scripts/**/*.mjs",
      "public/**",
    ],
  },
  ...config,
  ...fsdConfig,
  ...vitestConfig,
  {
    // Exceção de config (a diretiva inline é ignorada, `noInlineConfig`): o
    // `mock-router` tem de vir antes do import que ele mocka — o `vi.mock`
    // hoisted só intercepta imports resolvidos depois dele (ver o JSDoc lá).
    files: ["src/shared/test/mock-router.test.tsx"],
    rules: { "import-x/order": "off" },
  },
]
