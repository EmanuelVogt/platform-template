import { mswLoader } from "msw-storybook-addon/csf3"

import { ComponentDocsPage } from "./component-docs-page"
import { mergePreviewParameters } from "./preview-parameters"
import * as productSeam from "./preview.product"
import { StoryQueryClient } from "./story-query-client"
import { StoryRouter } from "./story-router"
import "../src/app/styles.css"

import type { Parameters, Preview } from "@storybook/react-vite"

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
    { docs: { page: ComponentDocsPage } },
    productParameters
  ),
  loaders: [mswLoader()],
  decorators: [
    (Story, { parameters }) => (
      <StoryQueryClient>
        <StoryRouter
          route={typeof parameters.route === "string" ? parameters.route : "/"}
        >
          <Story />
        </StoryRouter>
      </StoryQueryClient>
    ),
    ...productDecorators,
  ],
}

export default preview
