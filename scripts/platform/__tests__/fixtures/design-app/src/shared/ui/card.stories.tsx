import { Card, CardTitle } from "@/shared/ui/card"

export default { title: "UI/Card", component: Card }

export const Default = {
  render: () => (
    <Card>
      <CardTitle>Plan</CardTitle>
      Compound content
    </Card>
  ),
}
