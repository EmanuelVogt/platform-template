import { existsSync, readFileSync } from "node:fs"

const LOAD_ORDER = [
  "components/lib/react.production.js",
  "components/lib/react-dom.production.js",
  "components/bundle.css",
  "components/bundle.js",
]

// `patch` holds only the keys the builder owns, so merging it onto the live
// index never overwrites what the design page or its users added there.
export function buildIndex({ title, namespace, hasBundle, createdOnFiles }) {
  const patch = {
    title,
    namespace,
    libraries: hasBundle
      ? [
          {
            namespace,
            file: "components/bundle.js",
            css: "components/bundle.css",
            types: "components/index.d.ts",
          },
        ]
      : [],
    lastChange: { via: "design:build" },
  }
  const full = {
    v: 3,
    layout: "files",
    editing: "code",
    createdOnFiles,
    sections: [],
    groups: [],
    assetGroups: [],
    blobs: {},
    docs: [],
    ...patch,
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
