#!/usr/bin/env node
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { buildBundle, loadAppConfig, loadVite } from "./lib/bundle.mjs"
import { BuildError, parseArgs } from "./lib/cli.mjs"
import {
  assertNoNextImports,
  assertUniqueExports,
  createUiProgram,
  discoverComponents,
  discoverSourceFiles,
  discoverStories,
  uiDir,
  loadTypescript,
  makeTempDir,
  writeEntry,
} from "./lib/entry.mjs"
import { coverPreview, buildPreviews } from "./lib/previews.mjs"
import { buildHashes } from "./lib/hashes.mjs"
import { buildIndex, buildReadme, buildTimestamp } from "./lib/manifest.mjs"
import { buildReactLib, reactLibraries } from "./lib/react-lib.mjs"
import { react19Warnings } from "./lib/react-compat.mjs"
import { buildTokens, loadPostcss } from "./lib/tokens.mjs"
import { buildTypes } from "./lib/types.mjs"

export async function buildDesignSystem(opts) {
  const ts = loadTypescript(opts.resolveFrom)
  const files = discoverComponents(opts.app)
  assertNoNextImports(discoverSourceFiles(opts.app))
  const program = createUiProgram(ts, { ...opts, files })
  const owners = assertUniqueExports(ts, program, files)
  if (files.length > 0 && owners.size === 0) {
    throw new BuildError("shared/ui has component files but exports nothing")
  }
  const stories = discoverStories(ts, opts.app)
  for (const { title, name } of stories) {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
      throw new BuildError(
        `story title "${title}": a component name is one identifier, UI/<Comp>`
      )
    }
  }
  for (const warning of react19Warnings(ts, files)) {
    console.warn(`design:build: warning: ${warning}`)
  }

  const staging = path.join(opts.outRoot, ".staging")
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  const work = makeTempDir("ds-entry")
  try {
    const { vite, vitePath } = await loadVite(opts.resolveFrom)
    const write = (rel, text) => {
      const file = path.join(staging, rel)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, text)
    }
    const { tokens, css, skipped } = buildTokens({
      postcss: loadPostcss(vitePath),
      cssFile: opts.css,
      title: opts.title,
    })
    write("tokens.json", `${JSON.stringify(tokens, null, 2)}\n`)
    write("tokens.css", css)
    for (const entry of skipped) {
      console.warn(`design:build: token skipped (unsupported value) ${entry}`)
    }
    if (files.length > 0) {
      const appConfig = await loadAppConfig(vite, opts.app)
      const entry = writeEntry(work, { css: opts.css, files })
      const components = path.join(staging, "components")
      await buildBundle({
        vite,
        app: opts.app,
        appConfig,
        entry,
        namespace: opts.namespace,
        stories,
        outDir: components,
      })
      await buildReactLib({
        vite,
        resolveFrom: opts.resolveFrom,
        outDir: path.join(components, "lib"),
      })
      write("components/index.d.ts", buildTypes(ts, program, files))
      const exportsByFile = new Map()
      for (const [name, file] of owners) {
        exportsByFile.set(file, [...(exportsByFile.get(file) ?? []), name])
      }
      const previews = await buildPreviews({
        vite,
        app: opts.app,
        appConfig,
        namespace: opts.namespace,
        stories,
        uiDir: uiDir(opts.app),
        exportsByFile,
      })
      for (const { rel, html } of previews) write(rel, html)
    }
    // After the bundle build, which empties components/.
    const cover = coverPreview({
      title: opts.title,
      namespace: opts.namespace,
      stories,
      colors: tokens.color.tokens.slice(0, 4).map((t) => t.name),
    })
    write(cover.rel, cover.html)
    const hasBundle = files.length > 0
    write(
      "README.md",
      buildReadme({
        title: opts.title,
        namespace: opts.namespace,
        hasBundle,
        readmePath: opts.readme,
      })
    )
    const { full, patch } = buildIndex({
      title: opts.title,
      namespace: opts.namespace,
      libraries: hasBundle ? reactLibraries(opts.resolveFrom) : [],
      at: buildTimestamp(opts.app),
    })
    write("design-system.json", `${JSON.stringify(full, null, 2)}\n`)
    const hashes = buildHashes(staging)
    const project = path.join(opts.outRoot, "project")
    rmSync(project, { recursive: true, force: true })
    renameSync(staging, project)
    writeFileSync(
      path.join(opts.outRoot, "index.patch.json"),
      `${JSON.stringify(patch, null, 2)}\n`
    )
    writeFileSync(path.join(opts.outRoot, "hashes.json"), hashes)
  } finally {
    rmSync(work, { recursive: true, force: true })
    rmSync(staging, { recursive: true, force: true })
  }
}

async function main() {
  try {
    await buildDesignSystem(parseArgs(process.argv.slice(2), process.cwd()))
  } catch (error) {
    if (!(error instanceof BuildError)) throw error
    console.error(`design:build: ${error.message}`)
    process.exitCode = 1
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
