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

// Stand-in for a banner/notice plugin: text added after minification, so
// nothing but the builder's own escaping keeps `</script` and `<!--` out of
// the inlined output.
function noticePlugin() {
  return {
    name: "dummy-notice-plugin",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === "chunk") {
          chunk.code += "\n/* notice </script><!-- end */\n"
        }
      }
    },
  }
}

export default {
  plugins: [dummyPlugin(), noticePlugin()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  // Settings the design build must not inherit from the app.
  build: { outDir: "should-not-be-used" },
  server: { port: 1 },
}
