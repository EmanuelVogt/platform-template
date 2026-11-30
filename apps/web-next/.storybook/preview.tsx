import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mswLoader } from "msw-storybook-addon/csf3"
import { useMemo } from "react"

import { ComponentDocsPage } from "./component-docs-page"
import { mergePreviewParameters } from "./preview-parameters"
import * as productSeam from "./preview.product"

import type { Parameters, Preview } from "@storybook/nextjs-vite"

// A seam written before `productParameters` existed exports decorators only.
const { productDecorators, productParameters = {} } = productSeam as Omit<
  typeof productSeam,
  "productParameters"
> & {
  productParameters?: Parameters
}

const preview: Preview = {
  tags: ["autodocs"],
  parameters: mergePreviewParameters(
    { nextjs: { appDirectory: true }, docs: { page: ComponentDocsPage } },
    productParameters
  ),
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
