import { Badge } from "./badge"

const meta = {
  title: "UI/Badge",
  component: Badge,
  args: { children: "New" },
} satisfies Record<string, unknown>

export default meta

export const Default = {}

export const Danger = { args: { tone: "danger", children: "Overdue" } }
