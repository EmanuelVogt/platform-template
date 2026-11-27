import { HomePage } from "./home-page"

import type { Meta, StoryObj } from "@storybook/react-vite"

const meta = {
  title: "Screens/home/HomePage",
  component: HomePage,
  tags: ["autodocs"],
} satisfies Meta<typeof HomePage>

export default meta

type Story = StoryObj<typeof meta>

export const Default: Story = {}
