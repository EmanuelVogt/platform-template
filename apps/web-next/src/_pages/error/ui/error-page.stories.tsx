import { fn } from "storybook/test"

import ErrorPage from "./error-page"

import type { Meta, StoryObj } from "@storybook/nextjs-vite"

const meta = {
  title: "Screens/error/ErrorPage",
  component: ErrorPage,
  tags: ["autodocs"],
  args: {
    error: new Error("Falha ao carregar"),
    reset: fn(),
  },
} satisfies Meta<typeof ErrorPage>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
