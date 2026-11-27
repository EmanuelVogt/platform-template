import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"

import { BuildError } from "./cli.mjs"

const SHIMS = {
  react: "\0ds:react",
  "react-dom": "\0ds:react-dom",
  "react-dom/client": "\0ds:react-dom",
  "react/jsx-runtime": "\0ds:jsx",
  "react/jsx-dev-runtime": "\0ds:jsx",
}
const SHIM_SOURCES = {
  "\0ds:react": "module.exports=window.React",
  "\0ds:react-dom": "module.exports=window.ReactDOM",
  "\0ds:jsx":
    "const R=window.React;function jsx(t,p,k){return R.createElement(t,k===undefined?p:Object.assign({},p,{key:k}))}export{jsx,jsx as jsxs,jsx as jsxDEV};export const Fragment=R.Fragment;",
}

export async function loadVite(resolveFrom) {
  const req = createRequire(path.join(resolveFrom, "package.json"))
  const vitePath = req.resolve("vite")
  return { vite: await import(pathToFileURL(vitePath).href), vitePath }
}

// React and the JSX runtime come from window globals; any other react
// subpath would pull a second copy into the bundle, so it fails the build.
export function globalsPlugin() {
  return {
    name: "ds-react-globals",
    enforce: "pre",
    resolveId(id) {
      if (id in SHIMS) return SHIMS[id]
      if (id.startsWith("react/") || id.startsWith("react-dom/")) {
        this.error(`unsupported react subpath "${id}" in shared/ui`)
      }
    },
    load(id) {
      return SHIM_SOURCES[id]
    },
  }
}

// Only plugins, resolve and css are taken from the app config: build and
// server settings belong to the app, not to the design bundle.
export async function loadAppConfig(vite, app) {
  const loaded = await vite.loadConfigFromFile(
    { command: "build", mode: "design-system" },
    undefined,
    app
  )
  const config = loaded?.config ?? {}
  return {
    plugins: config.plugins ?? [],
    resolve: config.resolve ?? {},
    css: config.css,
  }
}

export function baseConfig(app, appConfig) {
  return {
    configFile: false,
    root: app,
    logLevel: "warn",
    publicDir: false,
    plugins: [...appConfig.plugins, globalsPlugin()],
    resolve: { ...appConfig.resolve, tsconfigPaths: true },
    css: appConfig.css,
    define: { "process.env.NODE_ENV": '"production"' },
  }
}

export function escapeHtmlSensitive(code) {
  return code.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--")
}

export function bundleHeader({ namespace, stories }) {
  const components = stories.map((s) => ({ name: s.name, title: s.title }))
  return `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace, components })} */`
}

export async function buildBundle({
  vite,
  app,
  appConfig,
  entry,
  namespace,
  stories,
  outDir,
}) {
  const config = baseConfig(app, appConfig)
  await vite.build({
    ...config,
    build: {
      outDir,
      emptyOutDir: true,
      minify: true,
      cssCodeSplit: false,
      lib: {
        entry,
        formats: ["iife"],
        name: namespace,
        fileName: () => "bundle.js",
        cssFileName: "bundle",
      },
      rolldownOptions: {
        output: { postBanner: bundleHeader({ namespace, stories }) },
      },
    },
  })
  const file = path.join(outDir, "bundle.js")
  const code = escapeHtmlSensitive(readFileSync(file, "utf8"))
  writeFileSync(file, code)
  if (!code.includes(`var ${namespace}`)) {
    throw new BuildError("bundle.js does not expose the namespace global")
  }
}
