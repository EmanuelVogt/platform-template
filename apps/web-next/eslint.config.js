import fsdNextConfig from "@workspace/eslint-config/fsd-next"
import config from "@workspace/eslint-config/react"
import { vitestConfig } from "@workspace/eslint-config/vitest"

export default [
  { ignores: [".next", "node_modules", ".turbo", "public/**"] },
  ...config,
  ...fsdNextConfig,
  ...vitestConfig,
]
