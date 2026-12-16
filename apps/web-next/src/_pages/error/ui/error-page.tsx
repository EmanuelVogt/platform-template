import { usePathname } from "next/navigation"
import { useEffect } from "react"

import { useErrorCopy } from "@/shared/config/error-copy"
import { forgetLastLocation } from "@/shared/lib/last-location"

type Props = {
  error: Error & { digest?: string }
  reset: () => void
}

export default function ErrorPage({ reset }: Props) {
  const pathname = usePathname()
  const copy = useErrorCopy()

  useEffect(() => {
    forgetLastLocation(pathname)
  }, [pathname])

  return (
    <main>
      <h1>{copy.title}</h1>
      <p>{copy.body}</p>
      <button type="button" onClick={reset}>
        {copy.retry}
      </button>
    </main>
  )
}
