import type { ComponentProps } from "react"

import { cn } from "@/shared/lib/cn"

export function Button({
  variant = "primary",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: "primary" | "ghost" }) {
  return (
    <button
      className={cn("btn", `btn-${variant}`, className)}
      data-plugin="__APP_PLUGIN__"
      {...props}
    />
  )
}
