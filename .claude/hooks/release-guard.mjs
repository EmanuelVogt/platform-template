#!/usr/bin/env node
// PreToolUse(Bash), template repository only: a `vX.Y.Z` tag is cut by
// `template-release.yml` after the full gate, never by hand — so "the tag exists" keeps
// meaning "the gate was green". Blocks creating such a tag, pushing one
// (`--tags`, `--follow-tags`, `refs/tags/`, a `vX.Y.Z` refspec) and
// `gh release create`, pointing at the `template-release` skill. Listing,
// verifying and deleting a local tag stay free; catalog entry tags
// (`catalog/<name>@x.y.z`, AD-040) are not `v*` and are not touched. Silent in a
// product (no `catalog/`), whose tags are its own business. Escape hatch:
// PLATFORM_RELEASE_GUARD_OFF=1. Harness tooling — not app code.
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

let data
try {
  data = JSON.parse(readFileSync(0, "utf8"))
} catch {
  process.exit(0)
}

if (process.env.PLATFORM_RELEASE_GUARD_OFF === "1") process.exit(0)
const command = data.tool_input?.command
if (typeof command !== "string") process.exit(0)
if (!/\b(git|gh)\b/.test(command)) process.exit(0)

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
if (!existsSync(path.join(projectDir, "catalog"))) process.exit(0)

const VERSION_TAG = /^(refs\/tags\/)?v\d+\.\d+\.\d+/
const TAG_READ_ONLY = new Set([
  "-l",
  "--list",
  "-d",
  "--delete",
  "-v",
  "--verify",
  "--contains",
  "--no-contains",
  "--points-at",
  "--merged",
  "--no-merged",
])

// Splits on shell separators and drops git's leading `-C <dir>` / `-c <k=v>`.
function segments(text) {
  return text
    .split(/&&|\|\||[;|\n]/)
    .map((segment) =>
      segment
        .trim()
        .split(/\s+/)
        .map((token) => token.replace(/^["']|["']$/g, ""))
        .filter(Boolean)
    )
    .filter((tokens) => tokens.length > 0)
}

function gitSubcommand(tokens) {
  const at = tokens.indexOf("git")
  if (at === -1) return undefined
  let index = at + 1
  while (tokens[index] === "-C" || tokens[index] === "-c") index += 2
  return { name: tokens[index], args: tokens.slice(index + 1) }
}

function violation(tokens) {
  const ghAt = tokens.indexOf("gh")
  if (
    ghAt !== -1 &&
    tokens[ghAt + 1] === "release" &&
    tokens[ghAt + 2] === "create"
  ) {
    return "`gh release create`"
  }
  const git = gitSubcommand(tokens)
  if (!git) return undefined
  if (git.name === "tag") {
    if (git.args.some((arg) => TAG_READ_ONLY.has(arg))) return undefined
    if (git.args.some((arg) => VERSION_TAG.test(arg))) return "`git tag v…`"
  }
  if (git.name === "push") {
    if (git.args.includes("--tags") || git.args.includes("--follow-tags")) {
      return "`git push --tags`"
    }
    const refspec = git.args.find((arg) => {
      const target = arg.replace(/^\+/, "").split(":").pop()
      return VERSION_TAG.test(target) || arg.includes("refs/tags/")
    })
    if (refspec) return `\`git push … ${refspec}\``
  }
  return undefined
}

const found = segments(command).map(violation).find(Boolean)
if (!found) process.exit(0)

process.stderr.write(
  `${found} blocked — in the template a vX.Y.Z tag and its GitHub Release are cut only by template-release.yml, after the full gate.

Release instead (skill \`template-release\`):
  pnpm platform release --push    # preflight, push main, dispatch template-release.yml for HEAD
  gh run list --workflow=template-release.yml
`
)
process.exit(2)
