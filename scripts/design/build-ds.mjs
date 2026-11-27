#!/usr/bin/env node
import { mkdirSync, renameSync, rmSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { buildBundle, loadAppConfig, loadVite } from "./lib/bundle.mjs"
import { BuildError, parseArgs } from "./lib/cli.mjs"
import {
  assertNoNextImports,
  assertUniqueExports,
  createUiProgram,
  discoverComponents,
  discoverStories,
  loadTypescript,
  makeTempDir,
  writeEntry,
} from "./lib/entry.mjs"
import { buildReactLib } from "./lib/react-lib.mjs"

export async function buildDesignSystem(opts) {
  const ts = loadTypescript(opts.resolveFrom)
  const files = discoverComponents(opts.app)
  assertNoNextImports(files)
  const program = createUiProgram(ts, { ...opts, files })
  const owners = assertUniqueExports(ts, program, files)
  if (files.length > 0 && owners.size === 0) {
    throw new BuildError("shared/ui has component files but exports nothing")
  }
  const stories = discoverStories(ts, opts.app)

  const staging = path.join(opts.outRoot, ".staging")
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(path.join(staging, "components"), { recursive: true })
  const work = makeTempDir("ds-entry")
  try {
    if (files.length > 0) {
      const { vite } = await loadVite(opts.resolveFrom)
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
    }
    const project = path.join(opts.outRoot, "project")
    rmSync(project, { recursive: true, force: true })
    renameSync(staging, project)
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
