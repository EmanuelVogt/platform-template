import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"

import { loadVite } from "../../design/lib/bundle.mjs"
import { buildTokens, loadPostcss } from "../../design/lib/tokens.mjs"
import { FIXTURE, RESOLVE_FROM } from "./fixtures/design-app/harness.mjs"

const { vitePath } = await loadVite(RESOLVE_FROM)
const postcss = loadPostcss(vitePath)
const FIXTURE_CSS = path.join(FIXTURE, "src/app/styles.css")

function tokensFor(css) {
  const dir = mkdtempSync(path.join(tmpdir(), "ds-tokens-"))
  try {
    const file = path.join(dir, "styles.css")
    writeFileSync(file, css)
    return buildTokens({ postcss, cssFile: file, title: "Kit" })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const FIXTURE_TOKENS = () =>
  buildTokens({ postcss, cssFile: FIXTURE_CSS, title: "Kit" })
const byName = (list) => Object.fromEntries(list.map((t) => [t.name, t]))

test("tokens.json is the type's list shape, not a name-to-value map (AC-09)", () => {
  const { tokens } = FIXTURE_TOKENS()
  assert.deepEqual(Object.keys(tokens), [
    "name",
    "version",
    "color",
    "type",
    "spacing",
    "radius",
  ])
  assert.equal(tokens.name, "Kit")
  assert.deepEqual(tokens.color.themes, [
    { id: "light", name: "Light" },
    { id: "dark", name: "Dark" },
  ])
  for (const list of [
    tokens.color.tokens,
    tokens.spacing.tokens,
    tokens.radius.tokens,
  ]) {
    assert.ok(Array.isArray(list))
    for (const entry of list) {
      assert.match(entry.name, /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/)
      assert.equal(typeof entry.usage, "string")
    }
  }
  assert.deepEqual(tokens.type, { fonts: [], families: {}, groups: [] })
})

test("a light-only app gets one theme (AC-09)", () => {
  const { tokens } = tokensFor(":root { --background: #fff }")
  assert.deepEqual(tokens.color.themes, [{ id: "light", name: "Light" }])
})

test("colors are light-first with oklch() kept verbatim (AC-09)", () => {
  const colors = byName(FIXTURE_TOKENS().tokens.color.tokens)
  assert.deepEqual(colors.background.value, {
    light: "oklch(1 0 0)",
    dark: "oklch(0.145 0 0)",
  })
  assert.deepEqual(Object.keys(colors.background.value), ["light", "dark"])
  assert.deepEqual(colors.foreground.value, {
    light: "oklch(0.145 0 0)",
    dark: "oklch(0.985 0 0)",
  })
})

test("dark values come from .dark, [data-theme] and prefers-color-scheme (AC-09)", () => {
  const colors = byName(FIXTURE_TOKENS().tokens.color.tokens)
  assert.equal(colors.background.value.dark, "oklch(0.145 0 0)")
  assert.equal(colors.primary.value.dark, "oklch(0.922 0 0)")
  assert.equal(colors.accent.value.dark, "oklch(0.7 0.1 250)")
})

test("var() becomes a {alias} reference, also under @theme inline (AC-09)", () => {
  const colors = byName(FIXTURE_TOKENS().tokens.color.tokens)
  assert.equal(colors.accent.value.light, "{primary}")
  assert.deepEqual(colors["color-background"].value, {
    light: "{background}",
  })
})

test("an alias of a missing token, or a named color, is skipped and reported (AC-09)", () => {
  const { tokens, skipped } = tokensFor(
    ":root { --a: var(--missing); --color-b: red; --c: #fff; --d: var(--c) }"
  )
  assert.deepEqual(
    tokens.color.tokens.map((t) => t.name),
    ["c", "d"]
  )
  assert.deepEqual(skipped, ["--color-b: red"])
})

test("radius and spacing are lists of lengths; var() lengths are resolved (AC-09)", () => {
  const { tokens } = FIXTURE_TOKENS()
  assert.deepEqual(
    tokens.radius.tokens.map(({ name, value }) => ({ name, value })),
    [
      { name: "radius", value: "0.625rem" },
      { name: "radius-lg", value: "0.625rem" },
    ]
  )
  assert.deepEqual(
    tokens.spacing.tokens.map(({ name, value }) => ({ name, value })),
    [
      { name: "spacing", value: "0.25rem" },
      { name: "spacing-4", value: "1rem" },
    ]
  )
})

test("calc() and color-mix() are skipped and reported (AC-09)", () => {
  const { tokens, skipped } = FIXTURE_TOKENS()
  assert.deepEqual(skipped, [
    "--ring: color-mix(in oklab, var(--primary) 50%, transparent)",
    "--gap: calc(var(--spacing) * 2)",
    "--surface: color-mix(in oklab, white 90%, black)",
    "--inset: calc(1rem * 2)",
  ])
  const names = [
    ...tokens.color.tokens,
    ...tokens.spacing.tokens,
    ...tokens.radius.tokens,
  ].map((t) => t.name)
  assert.ok(!names.includes("ring"))
  assert.ok(!names.includes("gap"))
  assert.ok(!names.includes("surface"))
  assert.ok(!names.includes("inset"))
})

test("plain declarations outside theme scopes are ignored (AC-09)", () => {
  const { tokens } = tokensFor(
    ".card { --local: oklch(0 0 0) }\n:root { --background: #fff }"
  )
  assert.deepEqual(
    tokens.color.tokens.map(({ name, value }) => ({ name, value })),
    [{ name: "background", value: { light: "#fff" } }]
  )
})

test("tokens.css line 1 is the generated header and mirrors tokens.json (AC-07)", () => {
  const { css } = buildTokens({ postcss, cssFile: FIXTURE_CSS, title: "Kit" })
  const lines = css.split("\n")
  assert.equal(lines[0], "/* Kit — generated from tokens.json */")
  assert.match(css, /:root \{[^}]*--background: oklch\(1 0 0\);/)
  assert.match(css, /--accent: var\(--primary\);/)
  assert.match(css, /--radius-lg: 0\.625rem;/)
  assert.match(
    css,
    /\.dark,\n\[data-theme="dark"\] \{[^}]*--background: oklch\(0\.145 0 0\);/
  )
  assert.ok(!css.includes("color-mix"))
})
