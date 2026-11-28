import { mergeConfig } from "vitest/config"

import base from "./vitest.config"

export default mergeConfig(base, {
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    name: "web-proposals",
    include: ["src/shared/test/proposals.check.tsx"],
    server: { deps: { inline: [/\.ca-plans/] } },
  },
})
