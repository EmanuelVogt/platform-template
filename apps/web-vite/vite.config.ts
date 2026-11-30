import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { resolveDevPort } from "./scripts/dev-port.mjs"
import { htmlEnvDefaults } from "./scripts/html-env-defaults.ts"

export default defineConfig({
  plugins: [react(), htmlEnvDefaults()],
  server: {
    port: resolveDevPort(),
    strictPort: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
