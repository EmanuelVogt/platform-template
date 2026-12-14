import path from "node:path"

import type { Plugin } from "vite"

const PROPOSALS_DIR = /[\\/]\.ca-plans[\\/]/
const BARE = /^(?![./\\\0]|[a-zA-Z]:|node:)/

// Proposal files live outside the app, so pnpm's strict layout hides the app's
// dependencies from them. Resolve their bare imports as if imported from the app.
export const proposalDeps = (appRoot: string): Plugin => ({
  name: "proposal-deps",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!importer || !PROPOSALS_DIR.test(importer) || !BARE.test(source))
      return null
    return this.resolve(source, path.join(appRoot, "package.json"), {
      ...options,
      skipSelf: true,
    })
  },
})
