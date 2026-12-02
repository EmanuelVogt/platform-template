import { describe, expect, it } from "vitest"

import { drainWithin } from "./bounded-drain"

describe("drainWithin", () => {
  it("true quando o trabalho termina dentro do prazo", async () => {
    await expect(drainWithin(Promise.resolve(), 50)).resolves.toBe(true)
  })

  it("false quando o prazo estoura antes do trabalho", async () => {
    await expect(drainWithin(new Promise(() => undefined), 10)).resolves.toBe(
      false
    )
  })
})
