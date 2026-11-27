import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const DARK_SELECTOR = /(^|[\s,>+~])\.dark\b|\[data-theme=["']?dark["']?\]/
const COLOR_VALUE =
  /^(?:#[0-9a-f]{3,8}|(?:oklch|oklab|lch|lab|hsla?|rgba?|hwb|color)\()/i
const UNSUPPORTED = /\b(?:calc|color-mix)\(/
const TOKEN_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const LENGTH = /^-?(?:\d+|\d*\.\d+)(?:px|rem|em|%)?$/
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

// A length cannot be an alias in the type's grammar, so var() chains are
// followed to the concrete value.
function resolveLength(name, light, seen = new Set()) {
  const value = light.get(name)
  const alias = ALIAS.exec(value ?? "")?.[1]
  if (!alias) return value
  if (seen.has(alias) || !light.has(alias)) return undefined
  return resolveLength(alias, light, seen.add(alias))
}

export function buildTokens({ postcss, cssFile, title }) {
  const { light, dark } = collect(postcss, readCss(cssFile))
  const skipped = []
  const skip = (name, value) => skipped.push(`--${name}: ${value}`)
  const usable = (name, value) => {
    if (UNSUPPORTED.test(value) || /var\(/.test(value) !== ALIAS.test(value)) {
      skip(name, value)
      return false
    }
    return true
  }
  const model = { colors: new Map(), radius: new Map(), space: new Map() }
  const names = new Set([...light.keys(), ...dark.keys()])
  for (const name of names) {
    const lightValue = light.get(name)
    const darkValue = dark.get(name)
    if (lightValue !== undefined && !usable(name, lightValue)) continue
    if (darkValue !== undefined && !usable(name, darkValue)) continue
    const group = family(name, lightValue ?? darkValue, light)
    if (!group) continue
    if (!TOKEN_NAME.test(name)) {
      skip(name, lightValue ?? darkValue)
      continue
    }
    if (group !== "colors") {
      const value =
        lightValue === undefined ? undefined : resolveLength(name, light)
      if (value === undefined) {
        if (lightValue !== undefined) skip(name, lightValue)
      } else if (LENGTH.test(value)) model[group].set(name, value)
      else skip(name, value)
      continue
    }
    const entry = {}
    if (lightValue !== undefined) entry.light = toToken(lightValue)
    if (darkValue !== undefined) entry.dark = toToken(darkValue)
    model.colors.set(name, entry)
  }
  dropBadColors(model.colors, skip)
  const taken = new Set(model.colors.keys())
  for (const group of ["radius", "space"]) {
    for (const name of model[group].keys()) {
      if (taken.has(name)) model[group].delete(name)
      taken.add(name)
    }
  }
  return {
    tokens: toTokensJson(title, model),
    css: tokensCss(title, model),
    skipped,
  }
}

// Colors the page cannot read drop there; report them here instead: a
// literal that is no color syntax, an alias of a missing token or of itself.
function dropBadColors(colors, skip) {
  const isColor = (name, value) => {
    const alias = /^\{(.+)\}$/.exec(value)?.[1]
    return alias ? alias !== name && colors.has(alias) : COLOR_VALUE.test(value)
  }
  let changed = true
  while (changed) {
    changed = false
    for (const [name, entry] of colors) {
      const bad = Object.values(entry).find((v) => !isColor(name, v))
      if (bad === undefined) continue
      skip(name, bad)
      colors.delete(name)
      changed = true
    }
  }
}

const usage = (name) => `Theme variable --${name}.`

function toTokensJson(title, { colors, radius, space }) {
  const themes = [{ id: "light", name: "Light" }]
  if ([...colors.values()].some((v) => v.dark)) {
    themes.push({ id: "dark", name: "Dark" })
  }
  const lengths = (map) => ({
    tokens: [...map].map(([name, value]) => ({
      name,
      value,
      usage: usage(name),
    })),
  })
  return {
    name: title,
    version: 1,
    color: {
      themes,
      tokens: [...colors].map(([name, value]) => ({
        name,
        value,
        usage: usage(name),
      })),
    },
    type: { fonts: [], families: {}, groups: [] },
    spacing: lengths(space),
    radius: lengths(radius),
  }
}

const asVar = (token) => {
  const alias = /^\{(.+)\}$/.exec(token)?.[1]
  return alias ? `var(--${alias})` : token
}

function tokensCss(title, { colors, radius, space }) {
  const block = (selector, entries) =>
    entries.length
      ? `${selector} {\n${entries.map(([n, v]) => `  --${n}: ${asVar(v)};`).join("\n")}\n}\n`
      : ""
  const root = [
    ...[...colors].filter(([, v]) => v.light).map(([n, v]) => [n, v.light]),
    ...radius,
    ...space,
  ]
  const dark = [...colors]
    .filter(([, v]) => v.dark)
    .map(([n, v]) => [n, v.dark])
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
