import { fn } from "storybook/test"

import { Button } from "./button"

export default {
  title: "UI/Button",
  component: Button,
  args: { children: "Save", onClick: fn() },
}

export const Default = {}

export const Ghost = { args: { variant: "ghost", children: "Cancel" } }
