import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"

import { BuildError } from "./cli.mjs"

const UI_DIRS = ["src/shared/ui", "shared/ui"]
const IGNORED_FILE =
  /(^index\.tsx?$|\.test\.tsx$|\.stories\.tsx$|^use-.*\.tsx$|\.d\.ts$)/

export function loadTypescript(resolveFrom) {
  return createRequire(path.join(resolveFrom, "package.json"))("typescript")
}

export function uiDir(app) {
  return UI_DIRS.map((d) => path.join(app, d)).find((d) => isDir(d))
}

function isDir(p) {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
    )
    .sort()
}

export function discoverComponents(app) {
  const dir = uiDir(app)
  if (!dir) return []
  return walk(dir).filter(
    (f) => f.endsWith(".tsx") && !IGNORED_FILE.test(path.basename(f))
  )
}

// Every non-story source under shared/ui, `.ts` included, for the next/* check.
export function discoverSourceFiles(app) {
  const dir = uiDir(app)
  if (!dir) return []
  return walk(dir).filter(
    (f) => /\.tsx?$/.test(f) && !/(\.stories\.tsx$|\.d\.ts$)/.test(f)
  )
}

export function discoverStoryFiles(app) {
  const dir = uiDir(app)
  if (!dir) return []
  return walk(dir).filter((f) => f.endsWith(".stories.tsx"))
}

export function createUiProgram(ts, { app, resolveFrom, files }) {
  const reactTypes = path.join(resolveFrom, "node_modules/@types/react")
  const config = ts.readConfigFile(
    path.join(app, "tsconfig.json"),
    ts.sys.readFile
  )
  const parsed = ts.parseJsonConfigFileContent(config.config ?? {}, ts.sys, app)
  const options = {
    ...parsed.options,
    noEmit: true,
    skipLibCheck: true,
    jsx: ts.JsxEmit.ReactJSX,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    pathsBasePath: app,
    typeRoots: [path.join(resolveFrom, "node_modules/@types")],
    paths: {
      react: [reactTypes],
      "react/*": [path.join(reactTypes, "*")],
      ...parsed.options.paths,
    },
  }
  return ts.createProgram(files, options)
}

// Exported names per file, split in values and types.
export function exportsOf(ts, program, file) {
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(file)
  const moduleSymbol = source && checker.getSymbolAtLocation(source)
  if (!moduleSymbol) return []
  return checker.getExportsOfModule(moduleSymbol).map((symbol) => {
    const target =
      symbol.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(symbol)
        : symbol
    return {
      name: symbol.name,
      symbol: target,
      isValue: Boolean(target.flags & ts.SymbolFlags.Value),
    }
  })
}

export function assertUniqueExports(ts, program, files) {
  const owners = new Map()
  for (const file of files) {
    for (const { name, isValue } of exportsOf(ts, program, file)) {
      if (!isValue || name === "default") continue
      const previous = owners.get(name)
      if (previous) {
        throw new BuildError(
          `export "${name}" is exported by two files: ${previous} and ${file}`
        )
      }
      owners.set(name, file)
    }
  }
  return owners
}

export function assertNoNextImports(files) {
  for (const file of files) {
    const text = readFileSync(file, "utf8")
    if (/(?:from\s+|import\s*\(?\s*)["']next(?:\/[^"']*)?["']/.test(text)) {
      throw new BuildError(
        `${file} imports next/*; shared/ui must be framework-free`
      )
    }
  }
}

// Title of each `UI/<Comp>` stories file, read from the default export meta:
// an inline object, or an identifier bound to one (`const meta = {…}`).
export function storyTitle(ts, file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TSX
  )
  const unwrap = (expr) => {
    while (
      ts.isSatisfiesExpression(expr) ||
      ts.isAsExpression(expr) ||
      ts.isParenthesizedExpression(expr)
    ) {
      expr = expr.expression
    }
    return expr
  }
  const bound = (name) => {
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name) {
          return decl.initializer
        }
      }
    }
    return undefined
  }
  let title
  for (const node of source.statements) {
    if (!ts.isExportAssignment(node)) continue
    let expr = unwrap(node.expression)
    if (ts.isIdentifier(expr)) {
      const init = bound(expr.text)
      if (init) expr = unwrap(init)
    }
    if (!ts.isObjectLiteralExpression(expr)) continue
    for (const prop of expr.properties) {
      if (
        ts.isPropertyAssignment(prop) &&
        prop.name.getText() === "title" &&
        ts.isStringLiteralLike(prop.initializer)
      ) {
        title = prop.initializer.text
      }
    }
  }
  return title
}

export function discoverStories(ts, app) {
  return discoverStoryFiles(app)
    .map((file) => {
      const title = storyTitle(ts, file)
      if (title === undefined) {
        throw new BuildError(
          `${file}: cannot read the story title (a string literal in the default export meta)`
        )
      }
      return { file, title }
    })
    .filter((s) => s.title.startsWith("UI/"))
    .map((s) => ({ ...s, name: s.title.slice(3) }))
}

export function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), `${prefix}-`))
  mkdirSync(dir, { recursive: true })
  return dir
}

// Every component file plus the theme CSS, so the bundle carries the theme.
export function writeEntry(dir, { css, files }) {
  const lines = [
    `import ${JSON.stringify(css)}`,
    ...files.map((f) => `export * from ${JSON.stringify(f)}`),
  ]
  const entry = path.join(dir, "entry.mjs")
  writeFileSync(entry, `${lines.join("\n")}\n`)
  return entry
}
