#!/usr/bin/env node
// SessionStart: one context block with (1) the template tags newer than
// `.copier-answers.yml`'s `_commit` plus the kernel advisories of the latest tag's remote
// feed, and (2) the advisories pending for installed modules (docs/advisories/APPLIED.md
// ledger). One `git ls-remote` per 24h per machine (tmpdir cache), silent offline, silent
// in the template repository (no `.copier-answers.yml`). Harness tooling — not app code.
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  computePending,
  loadAdvisories,
  readLedger,
} from "../../scripts/platform/lib/advisories.mjs"
import {
  fetchRemoteAdvisories,
  mergeAdvisories,
} from "../../scripts/platform/lib/advisory-feed.mjs"
import {
  hasVendoredEntries,
  readLock,
} from "../../scripts/platform/lib/lock.mjs"
import {
  buildTemplateBehindReport,
  cachedRemoteStableTags,
  computeTemplateStatus,
  parseInstalledVersion,
  readTemplateOrigin,
} from "../../scripts/platform/lib/template-version.mjs"

const formatAdvisory = (advisory) =>
  `${advisory.id} ${advisory.kind} ${advisory.severity} ${advisory.module}`

function templateBehind(projectDir, origin) {
  if (!origin) return null
  const cacheKey = createHash("sha1")
    .update(origin.source)
    .digest("hex")
    .slice(0, 12)
  const tags = cachedRemoteStableTags(origin.source, {
    cachePath: join(tmpdir(), `platform-template-tags-${cacheKey}.json`),
  })
  const status = computeTemplateStatus({ commit: origin.commit, tags })
  if (!status.installed || status.behind.length === 0) return null

  let pendingKernelAdvisories = []
  try {
    const feed = fetchRemoteAdvisories(origin.source, status.latest)
    const merged = mergeAdvisories(
      loadAdvisories(join(projectDir, "docs", "advisories")),
      feed.advisories
    )
    const ledger = readLedger(
      join(projectDir, "docs", "advisories", "APPLIED.md")
    )
    const { pending } = computePending(undefined, merged, ledger, {
      templateVersion: status.installed,
    })
    const byId = new Map(merged.map((advisory) => [advisory.id, advisory]))
    pendingKernelAdvisories = pending
      .filter((advisory) => advisory.module === "kernel")
      .map((advisory) => byId.get(advisory.id))
  } catch {
    // An unreachable or slow remote stays silent: the behind message alone still ships.
  }
  return buildTemplateBehindReport({ status, pendingKernelAdvisories })
}

function pendingAdvisories(projectDir, origin, isChild) {
  const lockPath = join(projectDir, ".platform-modules.lock")
  const lockFileMissing = !existsSync(lockPath)
  const lock = readLock(lockPath)
  const advisories = loadAdvisories(join(projectDir, "docs", "advisories"))
  const ledger = readLedger(
    join(projectDir, "docs", "advisories", "APPLIED.md")
  )
  const templateVersion = origin
    ? parseInstalledVersion(origin.commit)?.version
    : undefined
  const { noLock, pending } = computePending(lock, advisories, ledger, {
    templateVersion,
  })
  const kernelLines = pending
    .filter((advisory) => advisory.module === "kernel")
    .map(formatAdvisory)
  const entryLines =
    isChild && noLock && lockFileMissing && hasVendoredEntries(projectDir)
      ? ["no .platform-modules.lock — run platform module adopt"]
      : pending
          .filter((advisory) => advisory.module !== "kernel")
          .map(formatAdvisory)
  return [...kernelLines, ...entryLines].join("\n") || null
}

try {
  readFileSync(0, "utf8")
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
  const copierAnswersPath = join(projectDir, ".copier-answers.yml")
  const isChild = existsSync(copierAnswersPath)
  const origin = readTemplateOrigin(copierAnswersPath)
  const parts = []
  for (const part of [
    () => templateBehind(projectDir, origin),
    () => pendingAdvisories(projectDir, origin, isChild),
  ]) {
    try {
      const text = part()
      if (text) parts.push(text)
    } catch {
      // One failing source never hides the other.
    }
  }
  if (parts.length > 0)
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: parts.join("\n\n"),
        },
      })
    )
} catch {
  // A context hook must never break the session start: any failure exits silently.
}
process.exit(0)
