import { existsSync, globSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { mergeConfig } from "vitest/config"

import { proposalDeps } from "./.storybook/proposal-deps"
import base from "./vitest.config"

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.ca-plans"
)
export const PROPOSALS_CHECK = "src/shared/test/proposals.check.tsx"
export const proposalsInclude = (has: boolean) => (has ? [PROPOSALS_CHECK] : [])

export const hasProposals =
  existsSync(root) &&
  globSync("*/design/*.stories.tsx", { cwd: root }).length > 0

export default mergeConfig(base, {
  plugins: [proposalDeps(path.dirname(fileURLToPath(import.meta.url)))],
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    name: "web-proposals",
    include: proposalsInclude(hasProposals),
    passWithNoTests: true,
  },
})
