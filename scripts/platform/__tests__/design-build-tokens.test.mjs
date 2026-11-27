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

test("colors are light-first with oklch() kept verbatim (AC-09)", () => {
  const { tokens } = buildTokens({
    postcss,
    cssFile: FIXTURE_CSS,
    title: "Kit",
  })
  assert.deepEqual(tokens.colors.background, {
    light: "oklch(1 0 0)",
    dark: "oklch(0.145 0 0)",
  })
  assert.deepEqual(Object.keys(tokens.colors.background), ["light", "dark"])
  assert.deepEqual(tokens.colors.foreground, {
    light: "oklch(0.145 0 0)",
    dark: "oklch(0.985 0 0)",
  })
})

test("dark values come from .dark, [data-theme] and prefers-color-scheme (AC-09)", () => {
  const { tokens } = buildTokens({
    postcss,
    cssFile: FIXTURE_CSS,
    title: "Kit",
  })
  assert.equal(tokens.colors.background.dark, "oklch(0.145 0 0)")
  assert.equal(tokens.colors.primary.dark, "oklch(0.922 0 0)")
  assert.equal(tokens.colors.accent.dark, "oklch(0.7 0.1 250)")
})

test("var() becomes a {alias} reference, also under @theme inline (AC-09)", () => {
  const { tokens } = buildTokens({
    postcss,
    cssFile: FIXTURE_CSS,
    title: "Kit",
  })
  assert.equal(tokens.colors.accent.light, "{primary}")
  assert.deepEqual(tokens.colors["color-background"], { light: "{background}" })
  assert.equal(tokens.radius["radius-lg"], "{radius}")
})

test("radius and space families are collected (AC-09)", () => {
  const { tokens } = buildTokens({
    postcss,
    cssFile: FIXTURE_CSS,
    title: "Kit",
  })
  assert.deepEqual(tokens.radius, {
    radius: "0.625rem",
    "radius-lg": "{radius}",
  })
  assert.deepEqual(tokens.space, { spacing: "0.25rem", "spacing-4": "1rem" })
})

test("calc() and color-mix() are skipped and reported (AC-09)", () => {
  const { tokens, skipped } = buildTokens({
    postcss,
    cssFile: FIXTURE_CSS,
    title: "Kit",
  })
  assert.deepEqual(skipped, [
    "--ring: color-mix(in oklab, var(--primary) 50%, transparent)",
    "--gap: calc(var(--spacing) * 2)",
  ])
  assert.ok(!("ring" in tokens.colors))
  assert.ok(!("gap" in tokens.space))
})

test("plain declarations outside theme scopes are ignored (AC-09)", () => {
  const { tokens } = tokensFor(
    ".card { --local: oklch(0 0 0) }\n:root { --background: #fff }"
  )
  assert.deepEqual(tokens.colors, { background: { light: "#fff" } })
})

test("tokens.css line 1 is the generated header and mirrors tokens.json (AC-07)", () => {
  const { css } = buildTokens({ postcss, cssFile: FIXTURE_CSS, title: "Kit" })
  const lines = css.split("\n")
  assert.equal(lines[0], "/* Kit — generated from tokens.json */")
  assert.match(css, /:root \{[^}]*--background: oklch\(1 0 0\);/)
  assert.match(css, /--accent: var\(--primary\);/)
  assert.match(css, /--radius-lg: var\(--radius\);/)
  assert.match(
    css,
    /\.dark,\n\[data-theme="dark"\] \{[^}]*--background: oklch\(0\.145 0 0\);/
  )
  assert.ok(!css.includes("color-mix"))
})
