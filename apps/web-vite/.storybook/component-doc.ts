export function componentDocFor(
  fileName: string,
  docs: Record<string, string>
): string | undefined {
  const sibling = fileName
    .replace(/^\.\//, "")
    .replace(/\.stories\.[cm]?[jt]sx?$/, ".md")
  return docs[`../${sibling}`]
}
