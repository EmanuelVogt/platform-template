import { fn } from "storybook/test"

import { Button } from "./button"

const meta = {
  title: "UI/Button",
  component: Button,
  args: { children: "Save", onClick: fn() },
}

export default meta

export const Default = {}

export const Ghost = { args: { variant: "ghost", children: "Cancel" } }
