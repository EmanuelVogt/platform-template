import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

export class BuildError extends Error {}

const RESERVED_NAMESPACES = new Set(["React", "ReactDOM"])
const APP_CANDIDATES = ["apps/web", "apps/web-vite"]
const CSS_CANDIDATES = [
  "src/app/styles.css",
  "app/globals.css",
  "src/app/globals.css",
]
const FLAGS = new Set([
  "app",
  "namespace",
  "title",
  "css",
  "readme",
  "resolve-from",
])

export function validateNamespace(namespace) {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(namespace)) {
    throw new BuildError(
      `namespace "${namespace}" must match ^[A-Z][A-Za-z0-9]*$`
    )
  }
  if (RESERVED_NAMESPACES.has(namespace)) {
    throw new BuildError(`namespace "${namespace}" is reserved`)
  }
}

function readFlags(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const name = arg.startsWith("--") ? arg.slice(2) : ""
    if (!FLAGS.has(name) || i + 1 >= argv.length) {
      throw new BuildError(`unknown or incomplete argument "${arg}"`)
    }
    flags[name] = argv[(i += 1)]
  }
  return flags
}

export function parseArgs(argv, cwd) {
  const flags = readFlags(argv)
  const appRel =
    flags.app ??
    APP_CANDIDATES.find((c) => existsSync(path.join(cwd, c, "package.json")))
  if (!appRel) {
    throw new BuildError(
      `no app found (tried ${APP_CANDIDATES.join(", ")}); pass --app`
    )
  }
  const app = path.resolve(cwd, appRel)
  if (!existsSync(app)) {
    throw new BuildError(`app directory ${app} does not exist`)
  }
  const namespace = flags.namespace ?? "Ds"
  validateNamespace(namespace)
  const css = flags.css
    ? path.resolve(cwd, flags.css)
    : CSS_CANDIDATES.map((c) => path.join(app, c)).find((c) => existsSync(c))
  if (!css || !existsSync(css)) {
    throw new BuildError(`theme CSS not found; pass --css (app ${app})`)
  }
  return {
    cwd,
    app,
    namespace,
    title: flags.title ?? readPackageName(app) ?? "Design System",
    css,
    readme: path.resolve(cwd, flags.readme ?? "docs/design/README.md"),
    resolveFrom: path.resolve(cwd, flags["resolve-from"] ?? app),
    outRoot: path.join(cwd, ".design-system"),
  }
}

function readPackageName(app) {
  try {
    return JSON.parse(readFileSync(path.join(app, "package.json"), "utf8")).name
  } catch {
    return undefined
  }
}
