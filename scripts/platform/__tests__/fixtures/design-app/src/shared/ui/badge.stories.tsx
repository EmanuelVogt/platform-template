import { Badge } from "./badge"

export default {
  title: "UI/Badge",
  component: Badge,
  args: { children: "New" },
}

export const Default = {}

export const Danger = { args: { tone: "danger", children: "Overdue" } }
