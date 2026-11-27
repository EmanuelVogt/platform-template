import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"

const LOAD_ORDER = [
  "components/lib/react.production.js",
  "components/lib/react-dom.production.js",
  "components/bundle.css",
  "components/bundle.js",
]

// Timestamps must not depend on the wall clock, or two runs on the same
// input would differ (hashes.json): SOURCE_DATE_EPOCH, else the HEAD commit.
export function buildTimestamp(cwd, env = process.env) {
  let seconds = Number(env.SOURCE_DATE_EPOCH)
  if (!Number.isInteger(seconds) || env.SOURCE_DATE_EPOCH === "") {
    const head = spawnSync("git", ["log", "-1", "--format=%ct"], {
      cwd,
      encoding: "utf8",
    })
    seconds = head.status === 0 ? Number(head.stdout.trim()) : Number.NaN
  }
  const date = Number.isFinite(seconds) ? new Date(seconds * 1000) : new Date()
  return date.toISOString().replace(".000Z", "Z")
}

// `patch` holds only the keys the builder owns, so merging it onto the live
// index never overwrites what the design page or its users added there.
// `libraries` are what previews load besides the bundle (the Design System
// type's `{name, version, global, file}` entries); the bundle is `namespace`.
export function buildIndex({ title, namespace, libraries, at }) {
  const patch = {
    title,
    namespace,
    libraries,
    lastChange: {
      by: "design:build",
      at,
      via: "design:build",
      note: "generated from stories and theme CSS",
    },
  }
  const full = {
    v: 3,
    layout: "files",
    editing: "code",
    createdOnFiles: { v: 1, at },
    title,
    namespace,
    libraries,
    sections: {},
    groups: [],
    assetGroups: {},
    blobs: {},
    docs: { sections: [] },
    lastChange: patch.lastChange,
  }
  return { full, patch }
}

export function buildReadme({ title, namespace, hasBundle, readmePath }) {
  const lines = [`# ${title}`, ""]
  if (hasBundle) {
    lines.push(
      `Components are exposed on \`window.${namespace}\`. Load order: ${LOAD_ORDER.map((f) => `\`${f}\``).join(", ")}.`,
      ""
    )
  }
  lines.push(
    "This folder is generated. Edit code, run `pnpm design:build`; never edit files here.",
    ""
  )
  const custom =
    readmePath && existsSync(readmePath)
      ? readFileSync(readmePath, "utf8").trim()
      : "No product notes yet: add `docs/design/README.md` to describe the kit."
  lines.push(custom, "")
  return lines.join("\n")
}
