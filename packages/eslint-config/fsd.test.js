import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { lintFixture } from "./fsd-canary-fixture.js"
import { fsdConfig } from "./fsd.js"

describe("fsd lint canary", () => {
  it("blocks an upward import and flags a file outside every layer", async () => {
    const result = await lintFixture(
      fsdConfig,
      {
        "src/app/b.ts": "export const b = 1\n",
        "src/shared/lib/d.ts":
          "import { b } from '@/app/b'\nexport const d = b\n",
        "src/main.tsx": "export const m = 1\n",
        "src/stray.ts": "export const s = 1\n",
      },
      ["src/shared/lib/d.ts", "src/main.tsx", "src/stray.ts"]
    )
    assert.deepEqual(result["src/shared/lib/d.ts"], ["boundaries/dependencies"])
    assert.deepEqual(result["src/main.tsx"], [])
    assert.deepEqual(result["src/stray.ts"], ["boundaries/no-unknown-files"])
  })
})
