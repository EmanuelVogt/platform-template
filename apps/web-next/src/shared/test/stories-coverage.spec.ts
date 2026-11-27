/// <reference types="vite/types/importMeta.d.ts" />
import { describe, expect, it } from "vitest"

const IGNORED = [
  /(^|\/)app\//,
  /(^|\/)index\.tsx?$/,
  /\.test\.tsx$/,
  /\.stories\.tsx$/,
  /(^|\/)use-[^/]*\.tsx$/,
  /\.d\.ts$/,
]

const NEEDS_STORY = [/(^|\/)shared\/ui\/.+\.tsx$/, /-page\.tsx$/]

/** Returns the files that need a sibling `*.stories.tsx` and don't have one. */
function findMissingStories(files: string[]): string[] {
  const present = new Set(files)
  return files.filter(
    (file) =>
      !IGNORED.some((pattern) => pattern.test(file)) &&
      NEEDS_STORY.some((pattern) => pattern.test(file)) &&
      !present.has(file.replace(/\.tsx$/, ".stories.tsx"))
  )
}

const treeFiles = Object.keys(import.meta.glob("/src/**/*.{ts,tsx}"))

describe("findMissingStories", () => {
  it("flags a shared/ui file and a page without a sibling story", () => {
    expect(
      findMissingStories([
        "/src/shared/ui/a/b.tsx",
        "/src/_pages/x/ui/x-page.tsx",
      ])
    ).toEqual(["/src/shared/ui/a/b.tsx", "/src/_pages/x/ui/x-page.tsx"])
  })

  it("accepts files that have a sibling story", () => {
    expect(
      findMissingStories([
        "/src/shared/ui/a/b.tsx",
        "/src/shared/ui/a/b.stories.tsx",
        "/src/_pages/x/ui/x-page.tsx",
        "/src/_pages/x/ui/x-page.stories.tsx",
      ])
    ).toEqual([])
  })

  it("requires the story named after the file, not any story in the folder", () => {
    expect(
      findMissingStories([
        "/src/shared/ui/a/b.tsx",
        "/src/shared/ui/a/c.stories.tsx",
        "/src/_pages/x/ui/x-page.tsx",
        "/src/_pages/x/ui/other.stories.tsx",
      ])
    ).toEqual(["/src/shared/ui/a/b.tsx", "/src/_pages/x/ui/x-page.tsx"])
  })

  it("ignores index, tests, stories, use-* hooks, d.ts and app/**", () => {
    expect(
      findMissingStories([
        "/src/shared/ui/index.ts",
        "/src/shared/ui/a/index.tsx",
        "/src/shared/ui/a/b.test.tsx",
        "/src/shared/ui/a/use-b.tsx",
        "/src/shared/ui/a/b.d.ts",
        "/src/shared/ui/a/c.stories.tsx",
        "/app/x-page.tsx",
        "/src/shared/lib/helper.tsx",
      ])
    ).toEqual([])
  })

  it("passes on the real tree, which has pages", () => {
    const pages = treeFiles.filter((file) => file.endsWith("-page.tsx"))

    expect(pages.length).toBeGreaterThanOrEqual(1)
    expect(findMissingStories(treeFiles)).toEqual([])
  })
})
