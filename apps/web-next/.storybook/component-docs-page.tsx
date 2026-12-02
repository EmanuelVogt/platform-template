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

const docs = import.meta.glob<string>("../src/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
})

export function ComponentDocsPage() {
  const { preparedMeta } = useOf("meta", ["meta"])
  const { fileName } = preparedMeta.parameters as { fileName?: unknown }
  const text =
    typeof fileName === "string" ? componentDocFor(fileName, docs) : undefined

  return (
    <>
      {text ? <Markdown>{text}</Markdown> : null}
      <Title />
      <Subtitle />
      <Description />
      <Primary />
      <Controls />
      <Stories />
    </>
  )
}
