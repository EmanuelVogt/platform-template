import fsdNextConfig from "@workspace/eslint-config/fsd-next"
import config from "@workspace/eslint-config/react"
import { vitestConfig } from "@workspace/eslint-config/vitest"

export default [
  {
    ignores: [
      ".next",
      "node_modules",
      ".turbo",
      "scripts/**/*.mjs",
      "public/**",
    ],
  },
  ...config,
  ...fsdNextConfig,
  ...vitestConfig,
  {
    // Exceção de config (a diretiva inline é ignorada, `noInlineConfig`): o
    // `mock-router` tem de vir antes do import que ele mocka — o `vi.mock`
    // hoisted só intercepta imports resolvidos depois dele (ver o JSDoc lá).
    files: ["src/shared/test/mock-router.test.tsx"],
    rules: { "import-x/order": "off" },
  },
  {
    // Idem: o teste inspeciona a árvore de elementos React, não o DOM.
    files: ["src/_app/layout/root-layout.test.tsx"],
    rules: { "testing-library/no-node-access": "off" },
  },
]
