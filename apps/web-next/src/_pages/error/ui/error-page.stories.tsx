import { expect, fn } from "storybook/test"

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

export const Default: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Tentar novamente" })
    )
    await expect(args.reset).toHaveBeenCalledTimes(1)
  },
}
