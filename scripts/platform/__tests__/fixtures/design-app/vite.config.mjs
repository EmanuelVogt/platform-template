import path from "node:path"

// Stand-in for an app plugin: rewrites a marker so the tests can prove the
// app's own Vite config ran during the design build.
function dummyPlugin() {
  return {
    name: "dummy-app-plugin",
    transform(code, id) {
      if (!id.endsWith(".tsx") || !code.includes("__APP_PLUGIN__")) return
      return code.replaceAll("__APP_PLUGIN__", "plugin-ran")
    },
  }
}

export default {
  plugins: [dummyPlugin()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  // Settings the design build must not inherit from the app.
  build: { outDir: "should-not-be-used" },
  server: { port: 1 },
}
