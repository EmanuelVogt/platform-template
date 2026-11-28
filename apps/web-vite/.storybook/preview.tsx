import { mswLoader } from "msw-storybook-addon/csf3"

import { ComponentDocsPage } from "./component-docs-page"
import { productDecorators } from "./preview.product"
import { StoryQueryClient } from "./story-query-client"
import { StoryRouter } from "./story-router"
import "../src/app/styles.css"

import type { Preview } from "@storybook/react-vite"

const preview: Preview = {
  tags: ["autodocs"],
  parameters: { docs: { page: ComponentDocsPage } },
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
