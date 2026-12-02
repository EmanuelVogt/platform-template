import { queryClient } from "@/_app/config/query-client"
import { ROUTES } from "@/shared/config/routes"

export type UnauthorizedContext = { url?: string }

let exemption: ((context: UnauthorizedContext) => boolean) | undefined

export function registerUnauthorizedExemption(
  next: (context: UnauthorizedContext) => boolean
): void {
  exemption = next
}

export function handleUnauthorized(context: UnauthorizedContext): void {
  if (exemption?.(context)) return
  queryClient.clear()
  if (typeof window !== "undefined") window.location.assign(ROUTES.LOGIN)
}
