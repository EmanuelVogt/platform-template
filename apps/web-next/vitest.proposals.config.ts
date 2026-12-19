import { existsSync, globSync } from "node:fs"
import path from "node:path"

import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

import { proposalDeps } from "./.storybook/proposal-deps"

const root = path.resolve(__dirname, "../..")
export const PROPOSALS_CHECK = "src/shared/test/proposals.check.tsx"
export const proposalsInclude = (has: boolean) => (has ? [PROPOSALS_CHECK] : [])

export const hasProposals =
  existsSync(path.join(root, ".ca-plans")) &&
  globSync(".ca-plans/*/design/*.stories.tsx", { cwd: root }).length > 0

// Renders every `.ca-plans/*/design/*.stories.tsx` proposal; kept out of the
// default suite (its include is `src/**/*.{test,spec}`), run via `pnpm design:proposals`.
// No proposals: nothing is included and the run passes.
export default defineConfig({
  plugins: [react(), proposalDeps(__dirname)],
  envDir: false,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    // Proposals live outside the app and must share its React copy.
    dedupe: ["react", "react-dom"],
  },
  server: { fs: { allow: [root] } },
  test: {
    name: "web-proposals",
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: proposalsInclude(hasProposals),
    passWithNoTests: true,
    env: { NEXT_PUBLIC_API_URL: "http://localhost:3000" },
  },
})
