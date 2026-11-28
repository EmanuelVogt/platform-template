import { Markdown } from "@storybook/addon-docs/blocks"

import { designDocEntries } from "./design-docs"

const docs = import.meta.glob<string>("../../../docs/design/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
})

export function DesignSystemDocs() {
  return (
    <>
      {designDocEntries(docs).map(({ path, text }) => (
        <section key={path}>
          <Markdown>{text}</Markdown>
        </section>
      ))}
    </>
  )
}
