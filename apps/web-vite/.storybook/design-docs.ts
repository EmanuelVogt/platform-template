export type DesignDocEntry = { path: string; text: string }

export const EMPTY_DESIGN_DOCS =
  "No design docs yet — add markdown under docs/design/."

const ROOT = "../../../docs/design/"

const isReadme = (path: string) => path === "README.md"

/** Maps the raw `docs/design/**.md` glob to entries: README first, then path order. */
export function designDocEntries(
  docs: Record<string, string>
): DesignDocEntry[] {
  return Object.entries(docs)
    .map(([key, text]) => ({ path: key.replace(ROOT, ""), text }))
    .sort((a, b) => {
      if (isReadme(a.path) !== isReadme(b.path))
        return isReadme(a.path) ? -1 : 1
      return a.path.localeCompare(b.path)
    })
}
