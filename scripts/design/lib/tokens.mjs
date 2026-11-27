import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const DARK_SELECTOR = /(^|[\s,>+~])\.dark\b|\[data-theme=["']?dark["']?\]/
const COLOR_VALUE =
  /^(?:#[0-9a-f]{3,8}|(?:oklch|oklab|lch|lab|hsla?|rgba?|hwb|color)\()/i
const UNSUPPORTED = /\b(?:calc|color-mix)\(/
const ALIAS = /^var\(\s*--([\w-]+)\s*\)$/

export function loadPostcss(vitePath) {
  return createRequire(vitePath)("postcss")
}

// Root CSS plus every relative @import, in import order.
function readCss(file, seen = new Set()) {
  if (seen.has(file) || !existsSync(file)) return ""
  seen.add(file)
  const text = readFileSync(file, "utf8")
  const imports = [...text.matchAll(/@import\s+["'](\.[^"']+)["']/g)]
  return (
    imports
      .map((m) => readCss(path.resolve(path.dirname(file), m[1]), seen))
      .join("\n") + text
  )
}

function declarationMode(decl) {
  const parent = decl.parent
  if (parent?.type === "atrule" && parent.name === "theme") return "light"
  if (parent?.type !== "rule") return undefined
  const media = parent.parent?.type === "atrule" ? parent.parent : undefined
  if (DARK_SELECTOR.test(parent.selector)) return "dark"
  if (!parent.selectors.includes(":root")) return undefined
  if (!media) return "light"
  return media.name === "media" &&
    /prefers-color-scheme:\s*dark/.test(media.params)
    ? "media-dark"
    : undefined
}

function collect(postcss, css) {
  const light = new Map()
  const dark = new Map()
  const mediaDark = new Map()
  const target = { light, dark, "media-dark": mediaDark }
  postcss.parse(css).walkDecls(/^--/, (decl) => {
    const mode = declarationMode(decl)
    if (mode) target[mode].set(decl.prop.slice(2), decl.value.trim())
  })
  for (const [name, value] of mediaDark) {
    if (!dark.has(name)) dark.set(name, value)
  }
  return { light, dark }
}

function family(name, value, light) {
  if (/^radius/.test(name)) return "radius"
  if (/^(?:spacing|space)(?:-|$)/.test(name)) return "space"
  if (/^color-/.test(name) || COLOR_VALUE.test(value)) return "colors"
  const alias = ALIAS.exec(value)?.[1]
  if (alias && light.has(alias) && alias !== name) {
    return family(alias, light.get(alias), light)
  }
  return undefined
}

const toToken = (value) => {
  const alias = ALIAS.exec(value)?.[1]
  return alias ? `{${alias}}` : value
}

export function buildTokens({ postcss, cssFile, title }) {
  const { light, dark } = collect(postcss, readCss(cssFile))
  const skipped = []
  const tokens = { colors: {}, radius: {}, space: {} }
  const usable = (name, value) => {
    if (UNSUPPORTED.test(value) || /var\(/.test(value) !== ALIAS.test(value)) {
      skipped.push(`--${name}: ${value}`)
      return false
    }
    return true
  }
  const names = new Set([...light.keys(), ...dark.keys()])
  for (const name of names) {
    const lightValue = light.get(name)
    const darkValue = dark.get(name)
    if (lightValue !== undefined && !usable(name, lightValue)) continue
    if (darkValue !== undefined && !usable(name, darkValue)) continue
    const group = family(name, lightValue ?? darkValue, light)
    if (!group) continue
    if (group !== "colors") {
      if (lightValue !== undefined) tokens[group][name] = toToken(lightValue)
      continue
    }
    tokens.colors[name] = {}
    if (lightValue !== undefined)
      tokens.colors[name].light = toToken(lightValue)
    if (darkValue !== undefined) tokens.colors[name].dark = toToken(darkValue)
  }
  return { tokens, css: tokensCss(title, tokens), skipped }
}

const asVar = (token) => {
  const alias = /^\{(.+)\}$/.exec(token)?.[1]
  return alias ? `var(--${alias})` : token
}

function tokensCss(title, tokens) {
  const block = (selector, entries) =>
    entries.length
      ? `${selector} {\n${entries.map(([n, v]) => `  --${n}: ${asVar(v)};`).join("\n")}\n}\n`
      : ""
  const colors = Object.entries(tokens.colors)
  const root = [
    ...colors.filter(([, v]) => v.light).map(([n, v]) => [n, v.light]),
    ...Object.entries(tokens.radius),
    ...Object.entries(tokens.space),
  ]
  const dark = colors.filter(([, v]) => v.dark).map(([n, v]) => [n, v.dark])
  return [
    `/* ${title} — generated from tokens.json */`,
    "",
    block(":root", root),
    block('.dark,\n[data-theme="dark"]', dark),
  ]
    .join("\n")
    .trimEnd()
    .concat("\n")
}
