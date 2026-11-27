import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

import { makeTempDir } from "./entry.mjs"

// Entries of the index's `libraries`, in load order; versions are the app's.
export function reactLibraries(resolveFrom) {
  const req = createRequire(path.join(resolveFrom, "package.json"))
  return [
    ["react", "React"],
    ["react-dom", "ReactDOM"],
  ].map(([name, global]) => ({
    name,
    version: req(`${name}/package.json`).version,
    global,
    file: `components/lib/${name}.production.js`,
  }))
}

// The app's own React ships as IIFE files so previews run the same React
// the app tests against; bundle.js reads it from window.
export async function buildReactLib({ vite, resolveFrom, outDir }) {
  const req = createRequire(path.join(resolveFrom, "package.json"))
  const work = makeTempDir("ds-react-lib")
  try {
    const reactEntry = path.join(work, "react-entry.cjs")
    const domEntry = path.join(work, "react-dom-entry.cjs")
    writeFileSync(
      reactEntry,
      `module.exports = require(${JSON.stringify(req.resolve("react"))})\n`
    )
    writeFileSync(
      domEntry,
      `module.exports = Object.assign({}, require(${JSON.stringify(req.resolve("react-dom"))}), require(${JSON.stringify(req.resolve("react-dom/client"))}))\n`
    )
    const reactGlobal = {
      name: "ds-react-global",
      enforce: "pre",
      resolveId: (id) => (id === "react" ? "\0ds:react" : undefined),
      load: (id) =>
        id === "\0ds:react" ? "module.exports=window.React" : undefined,
    }
    mkdirSync(outDir, { recursive: true })
    for (const [name, global, entry, plugins] of [
      ["react", "React", reactEntry, []],
      ["react-dom", "ReactDOM", domEntry, [reactGlobal]],
    ]) {
      await vite.build({
        configFile: false,
        root: work,
        logLevel: "warn",
        publicDir: false,
        plugins,
        define: { "process.env.NODE_ENV": '"production"' },
        build: {
          outDir,
          emptyOutDir: false,
          minify: true,
          lib: {
            entry,
            formats: ["iife"],
            name: global,
            fileName: () => `${name}.production.js`,
          },
        },
      })
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
