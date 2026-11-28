import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mswLoader } from "msw-storybook-addon/csf3"
import { useMemo } from "react"

import { ComponentDocsPage } from "./component-docs-page"
import { productDecorators, productParameters } from "./preview.product"

import type { Preview } from "@storybook/nextjs-vite"

const preview: Preview = {
  tags: ["autodocs"],
  parameters: {
    nextjs: { appDirectory: true },
    docs: { page: ComponentDocsPage },
    ...productParameters,
  },
  loaders: [mswLoader()],
  decorators: [
    (Story) => {
      const queryClient = useMemo(
        () =>
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          }),
        []
      )
      return (
        <QueryClientProvider client={queryClient}>
          <Story />
        </QueryClientProvider>
      )
    },
    ...productDecorators,
  ],
}

export default preview
