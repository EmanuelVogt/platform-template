/** Maps a CSF file name (`./src/shared/ui/button.stories.tsx`) to its sibling `button.md` text. */
export function componentDocFor(
  fileName: string,
  docs: Record<string, string>
): string | undefined {
  const sibling = fileName
    .replace(/^\.\//, "../")
    .replace(/\.stories\.[^./]+$/, ".md")
  return docs[sibling]
}
