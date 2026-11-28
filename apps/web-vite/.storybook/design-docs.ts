export type DesignDocEntry = { path: string; text: string }

export const designDocsEmptyText =
  "Nenhum documento em docs/design ainda. Crie docs/design/README.md com o brand book do produto."

function isReadme(path: string) {
  return /(^|\/)readme\.md$/i.test(path) && !path.includes("/patterns/")
}

export function designDocEntries(
  docs: Record<string, string>
): DesignDocEntry[] {
  const entries = Object.entries(docs)
    .map(([path, text]) => ({ path, text }))
    .sort((a, b) => {
      const byReadme = Number(isReadme(b.path)) - Number(isReadme(a.path))
      return byReadme || a.path.localeCompare(b.path)
    })
  return entries.length > 0
    ? entries
    : [{ path: "", text: designDocsEmptyText }]
}
