import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createApp } from "../src/main"

import type * as DocsModule from "../src/docs/docs"
import type { INestApplication } from "@nestjs/common"

const { order } = vi.hoisted(() => ({ order: [] as string[] }))

vi.mock("../src/bootstrap.product", () => ({
  bootstrapProduct: async () => {
    order.push("bootstrapProduct")
  },
}))

// Substitui o mount real (pacote ESM do Scalar) por um registro de ordem — o
// que este spec mede é a posição no boot, não a UI de docs em si.
vi.mock("../src/docs/docs", async (importOriginal) => {
  const actual = await importOriginal<typeof DocsModule>()
  return {
    ...actual,
    mountDocs: async () => {
      order.push("mountDocs")
    },
  }
})

describe("bootstrap.product (e2e)", () => {
  let app: INestApplication | undefined

  beforeEach(() => {
    order.length = 0
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it("o seam do produto roda depois de mountDocs", async () => {
    app = await createApp()
    expect(order).toEqual(["mountDocs", "bootstrapProduct"])
  })

  it("createApp só resolve depois que o seam do produto termina — logo, sempre antes de listen", async () => {
    app = await createApp()
    expect(order.at(-1)).toBe("bootstrapProduct")
  })
})
