import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { mergeConfig } from "vite"

import { proposalDeps } from "./proposal-deps"

import type { StorybookConfig } from "@storybook/nextjs-vite"

const here = path.dirname(fileURLToPath(import.meta.url))
const hasPlans = existsSync(path.resolve(here, "../../../.ca-plans"))

const config: StorybookConfig = {
  stories: [
    "./design-system.mdx",
    "../src/**/*.stories.@(ts|tsx)",
    ...(hasPlans ? ["../../../.ca-plans/*/design/*.stories.tsx"] : []),
  ],
  addons: ["@storybook/addon-docs", "msw-storybook-addon"],
  framework: "@storybook/nextjs-vite",
  staticDirs: ["./public"],
  // Proposal stories live outside the app: one React copy, and the app's dependencies.
  viteFinal: (viteConfig) =>
    mergeConfig(viteConfig, {
      plugins: [proposalDeps(path.resolve(here, ".."))],
      resolve: { dedupe: ["react", "react-dom"] },
    }),
}

export default config
