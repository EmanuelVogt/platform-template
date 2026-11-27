import assert from "node:assert/strict"
import { test } from "node:test"

import {
  createUiProgram,
  discoverComponents,
  loadTypescript,
} from "../../design/lib/entry.mjs"
import { buildTypes } from "../../design/lib/types.mjs"
import { FIXTURE, RESOLVE_FROM } from "./fixtures/design-app/harness.mjs"

function declarations() {
  const ts = loadTypescript(RESOLVE_FROM)
  const files = discoverComponents(FIXTURE)
  const program = createUiProgram(ts, {
    app: FIXTURE,
    resolveFrom: RESOLVE_FROM,
    files,
  })
  return buildTypes(ts, program, files)
}

test("every export of every component file is declared (AC-07)", () => {
  const dts = declarations()
  for (const name of [
    "Badge",
    "Button",
    "Card",
    "CardTitle",
    "Counter",
    "Snippet",
  ]) {
    assert.match(dts, new RegExp(`export declare function ${name}\\(`), name)
  }
})

test("a <Comp>Props type exists for every component (AC-07)", () => {
  const dts = declarations()
  for (const name of ["Button", "Card", "CardTitle", "Counter", "Snippet"]) {
    assert.match(dts, new RegExp(`^export type ${name}Props = `, "m"), name)
  }
})

test("props are expanded from the checker, not left as any (AC-07)", () => {
  const dts = declarations()
  assert.match(
    dts,
    /^export type ButtonProps = .*variant\?: "primary" \| "ghost"/m
  )
  assert.match(
    dts,
    /^export type ButtonProps = .*React\.ButtonHTMLAttributes<HTMLButtonElement>/m
  )
  assert.match(dts, /export type CardProps = \{ children\?: React\.ReactNode/)
})

test("a kit's own exported props type is kept, not duplicated (AC-07)", () => {
  const dts = declarations()
  assert.equal(dts.match(/^export type BadgeProps /gm)?.length, 1)
  assert.match(
    dts,
    /export type BadgeProps = \{[^}]*tone\?: "neutral" \| "danger"/
  )
})

test("declarations come out as one text with no outFile artifacts (AC-07)", () => {
  const dts = declarations()
  assert.ok(dts.startsWith('import type * as React from "react"'))
  assert.ok(!dts.includes("any;"), "no type collapsed to any")
})
