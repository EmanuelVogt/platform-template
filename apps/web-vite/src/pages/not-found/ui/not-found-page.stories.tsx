import { expect } from "storybook/test"

import { NotFoundPage } from "./not-found-page"

import type { Meta, StoryObj } from "@storybook/react-vite"

const meta = {
  title: "Screens/not-found/NotFoundPage",
  component: NotFoundPage,
  tags: ["autodocs"],
} satisfies Meta<typeof NotFoundPage>

export default meta

type Story = StoryObj<typeof meta>

export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("link", { name: "Voltar ao início" })
    ).toHaveAttribute("href", "/")
  },
}
