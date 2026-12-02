import { usePathname } from "next/navigation"
import { useEffect } from "react"

import { forgetLastLocation } from "@/shared/lib/last-location"

type Props = {
  error: Error & { digest?: string }
  reset: () => void
}

export default function ErrorPage({ reset }: Props) {
  const pathname = usePathname()

  useEffect(() => {
    forgetLastLocation(pathname)
  }, [pathname])

  return (
    <main>
      <h1>Algo deu errado</h1>
      <p>Não foi possível carregar esta página. Tente novamente.</p>
      <button type="button" onClick={reset}>
        Tentar novamente
      </button>
    </main>
  )
}
