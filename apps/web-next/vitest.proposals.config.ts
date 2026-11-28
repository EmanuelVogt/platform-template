import path from "node:path"

import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

// Renders every `.ca-plans/*/design/*.stories.tsx` proposal; kept out of the
// default suite (its include is `src/**/*.{test,spec}`), run via `pnpm design:proposals`.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    // Proposals live outside the app and must share its React copy.
    dedupe: ["react", "react-dom"],
  },
  server: { fs: { allow: [path.resolve(__dirname, "../..")] } },
  test: {
    name: "web-proposals",
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["src/shared/test/proposals.check.tsx"],
    env: { NEXT_PUBLIC_API_URL: "http://localhost:3000" },
  },
})
