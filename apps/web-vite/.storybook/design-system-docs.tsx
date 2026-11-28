import { Markdown } from "@storybook/addon-docs/blocks"

import { designDocEntries, EMPTY_DESIGN_DOCS } from "./design-docs"

const designDocs = import.meta.glob<string>("../../../docs/design/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
})

/** One section per `docs/design/**.md`, README first. */
export function DesignSystemDocs() {
  const entries = designDocEntries(designDocs)

  if (entries.length === 0) return <p>{EMPTY_DESIGN_DOCS}</p>

  return (
    <>
      {entries.map(({ path, text }) => (
        <section key={path}>
          <Markdown>{text}</Markdown>
        </section>
      ))}
    </>
  )
}
