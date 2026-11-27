import type { ReactNode } from "react"

export interface BadgeProps {
  tone?: "neutral" | "danger"
  children?: ReactNode
}

export function Badge({ tone = "neutral", children }: BadgeProps) {
  return <span data-tone={tone}>{children}</span>
}
