import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it, vi } from "vitest"

import { proposalDeps } from "../../../.storybook/proposal-deps"

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)

function resolveFrom(source: string, importer: string | undefined) {
  const resolve = vi.fn().mockResolvedValue({ id: "resolved" })
  const plugin = proposalDeps(appRoot)
  const hook = plugin.resolveId as (
    this: unknown,
    source: string,
    importer: string | undefined,
    options: object
  ) => Promise<unknown>
  return {
    resolve,
    result: hook.call({ resolve }, source, importer, {}),
  }
}

describe("proposalDeps", () => {
  it("resolves a proposal's bare import from the app package", async () => {
    const { resolve, result } = resolveFrom(
      "zod",
      "/repo/.ca-plans/run/design/proposal.stories.tsx"
    )

    expect(await result).toEqual({ id: "resolved" })
    expect(resolve).toHaveBeenCalledWith(
      "zod",
      path.join(appRoot, "package.json"),
      { skipSelf: true }
    )
  })

  it.each([
    ["zod", "/repo/apps/web/src/a.ts"],
    ["./local", "/repo/.ca-plans/run/design/proposal.stories.tsx"],
    ["/abs/file", "/repo/.ca-plans/run/design/proposal.stories.tsx"],
    ["node:path", "/repo/.ca-plans/run/design/proposal.stories.tsx"],
    ["zod", undefined],
  ])("leaves %s from %s alone", async (source, importer) => {
    const { resolve, result } = resolveFrom(source, importer)

    expect(await result).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
  })
})
