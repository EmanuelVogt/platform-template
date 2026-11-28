import {
  Controls,
  Description,
  Markdown,
  Primary,
  Stories,
  Subtitle,
  Title,
  useOf,
} from "@storybook/addon-docs/blocks"

import { componentDocFor } from "./component-doc"

const componentDocs = import.meta.glob<string>("../src/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
})

/** Docs page: the sibling `.md` of the component first, then the autodocs blocks. */
export function ComponentDocsPage() {
  const { preparedMeta } = useOf("meta", ["meta"])
  const fileName = (preparedMeta.parameters as { fileName?: string }).fileName
  const doc = fileName ? componentDocFor(fileName, componentDocs) : undefined

  return (
    <>
      {doc ? <Markdown>{doc}</Markdown> : null}
      <Title />
      <Subtitle />
      <Description />
      <Primary />
      <Controls />
      <Stories />
    </>
  )
}
