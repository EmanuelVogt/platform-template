import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"

import "@testing-library/jest-dom/vitest"
import "@/app/config/zod-locale"

afterEach(() => {
  cleanup()
})

// jsdom não implementa estas APIs; componentes de UI (popovers, selects,
// gráficos) as chamam ao montar, e as stories renderizam esses componentes.
class ResizeObserverStub {
  observe = (): void => undefined
  unobserve = (): void => undefined
  disconnect = (): void => undefined
}
globalThis.ResizeObserver = ResizeObserverStub

window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as MediaQueryList

Element.prototype.hasPointerCapture = () => false
Element.prototype.setPointerCapture = () => undefined
Element.prototype.releasePointerCapture = () => undefined
Element.prototype.scrollIntoView = () => undefined
