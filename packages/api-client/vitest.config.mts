import { defineConfig } from "vitest/config"

// Projeto do transporte (`src/client.ts`): CSRF double-submit, serializador de
// array, 401 e correlationId. O ambiente é `node`; o `document` que o transporte
// lê é stubado no teste, sem puxar jsdom para este pacote.
export default defineConfig({
  test: {
    name: "api-client",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
})
