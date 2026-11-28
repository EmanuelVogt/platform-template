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

const KIT_COMPONENT = [
  /(^|\/)shared\/ui\/.+\.tsx$/,
  /(^|\/)widgets\/[^/]+\/ui\/.+\.tsx$/,
]
const NEEDS_STORY = [...KIT_COMPONENT, /-page\.tsx$/]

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

/** Returns the shared/ui and widgets/<slice>/ui files that lack a sibling `*.md`. */
function findMissingDocs(files: string[]): string[] {
  const present = new Set(files)
  return files.filter(
    (file) =>
      !IGNORED.some((pattern) => pattern.test(file)) &&
      KIT_COMPONENT.some((pattern) => pattern.test(file)) &&
      !present.has(file.replace(/\.tsx$/, ".md"))
  )
}

const treeFiles = Object.keys(import.meta.glob("/src/**/*.{ts,tsx,md}"))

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

  it("flags a widgets/<slice>/ui component without a sibling story", () => {
    expect(
      findMissingStories([
        "/src/widgets/header/ui/header.tsx",
        "/src/widgets/sidebar/ui/sidebar.tsx",
        "/src/widgets/sidebar/ui/sidebar.stories.tsx",
      ])
    ).toEqual(["/src/widgets/header/ui/header.tsx"])
  })

  it("passes on the real tree, which has pages", () => {
    const pages = treeFiles.filter((file) => file.endsWith("-page.tsx"))

    expect(pages.length).toBeGreaterThanOrEqual(1)
    expect(findMissingStories(treeFiles)).toEqual([])
  })
})

describe("findMissingDocs", () => {
  it("flags shared/ui and widgets/*/ui components without a sibling .md", () => {
    expect(
      findMissingDocs([
        "/src/shared/ui/a/b.tsx",
        "/src/widgets/header/ui/header.tsx",
        "/src/widgets/header/ui/header.md",
        "/src/widgets/sidebar/ui/sidebar.tsx",
      ])
    ).toEqual(["/src/shared/ui/a/b.tsx", "/src/widgets/sidebar/ui/sidebar.tsx"])
  })

  it("accepts components that have a sibling .md", () => {
    expect(
      findMissingDocs([
        "/src/shared/ui/a/b.tsx",
        "/src/shared/ui/a/b.md",
        "/src/widgets/header/ui/header.tsx",
        "/src/widgets/header/ui/header.md",
      ])
    ).toEqual([])
  })

  it("applies the same ignore list as stories", () => {
    expect(
      findMissingDocs([
        "/src/shared/ui/a/index.tsx",
        "/src/shared/ui/a/b.test.tsx",
        "/src/shared/ui/a/use-b.tsx",
        "/src/shared/ui/a/c.stories.tsx",
        "/src/shared/ui/a/d.d.ts",
        "/src/widgets/header/ui/index.ts",
      ])
    ).toEqual([])
  })

  it("does not ask for a .md on pages or on slices outside the kit", () => {
    expect(
      findMissingDocs([
        "/src/_pages/x/ui/x-page.tsx",
        "/src/features/y/ui/y.tsx",
      ])
    ).toEqual([])
  })

  it("keeps requiring the story when only the .md exists", () => {
    const files = ["/src/shared/ui/a/b.tsx", "/src/shared/ui/a/b.md"]

    expect(findMissingDocs(files)).toEqual([])
    expect(findMissingStories(files)).toEqual(["/src/shared/ui/a/b.tsx"])
  })

  it("passes on the real tree", () => {
    expect(findMissingDocs(treeFiles)).toEqual([])
  })
})
