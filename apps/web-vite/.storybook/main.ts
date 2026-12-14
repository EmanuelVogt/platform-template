import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { proposalDeps } from "./proposal-deps"

import type { StorybookConfig } from "@storybook/react-vite"

const here = path.dirname(fileURLToPath(import.meta.url))
const proposals = "../../../.ca-plans/*/design/*.stories.tsx"
const hasProposals = existsSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../.ca-plans"
  )
)

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: [
    "./design-system.mdx",
    "../src/**/*.stories.@(ts|tsx)",
    ...(hasProposals ? [proposals] : []),
  ],
  addons: ["@storybook/addon-docs", "msw-storybook-addon"],
  staticDirs: ["./public"],
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    plugins: [
      ...(viteConfig.plugins ?? []),
      proposalDeps(path.resolve(here, "..")),
    ],
    resolve: {
      ...viteConfig.resolve,
      dedupe: [...(viteConfig.resolve?.dedupe ?? []), "react", "react-dom"],
    },
  }),
}

export default config
