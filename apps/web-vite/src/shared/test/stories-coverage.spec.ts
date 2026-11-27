import { describe, expect, it } from "vitest"

const IGNORED = [
  /(^|\/)index\.tsx?$/,
  /\.test\.tsx$/,
  /\.stories\.tsx$/,
  /(^|\/)use-[^/]*\.tsx$/,
  /\.d\.ts$/,
]

function needsStory(path: string): boolean {
  if (IGNORED.some((pattern) => pattern.test(path))) return false
  if (!path.endsWith(".tsx")) return false
  return (
    path.includes("shared/ui/") ||
    (path.includes("pages/") && path.endsWith("-page.tsx"))
  )
}

/** Caminhos de componente/página sem `<nome>.stories.tsx` ao lado. */
function missingStories(paths: string[]): string[] {
  const known = new Set(paths)
  return paths
    .filter(needsStory)
    .filter((path) => !known.has(path.replace(/\.tsx$/, ".stories.tsx")))
    .sort()
}

describe("missingStories", () => {
  it("flags a shared/ui component and a page without a sibling story", () => {
    const missing = missingStories([
      "src/shared/ui/a/b.tsx",
      "src/pages/x/ui/x-page.tsx",
    ])

    expect(missing).toEqual([
      "src/pages/x/ui/x-page.tsx",
      "src/shared/ui/a/b.tsx",
    ])
  })

  it("accepts files that have a sibling story", () => {
    const missing = missingStories([
      "src/shared/ui/a/b.tsx",
      "src/shared/ui/a/b.stories.tsx",
      "src/pages/x/ui/x-page.tsx",
      "src/pages/x/ui/x-page.stories.tsx",
    ])

    expect(missing).toEqual([])
  })

  it("flags a component whose only neighbour story has another name", () => {
    const missing = missingStories([
      "src/shared/ui/a/b.tsx",
      "src/shared/ui/a/c.stories.tsx",
      "src/pages/x/ui/x-page.tsx",
      "src/pages/x/ui/other.stories.tsx",
    ])

    expect(missing).toEqual([
      "src/pages/x/ui/x-page.tsx",
      "src/shared/ui/a/b.tsx",
    ])
  })

  it("ignores index, tests, stories, use-* hooks and declaration files", () => {
    const missing = missingStories([
      "src/shared/ui/index.ts",
      "src/shared/ui/index.tsx",
      "src/shared/ui/a/b.test.tsx",
      "src/shared/ui/a/use-b.tsx",
      "src/shared/ui/a/c.stories.tsx",
      "src/shared/ui/a/d.d.ts",
    ])

    expect(missing).toEqual([])
  })

  it("does not ask for stories on non-page files outside shared/ui", () => {
    const missing = missingStories([
      "src/pages/x/ui/x-card.tsx",
      "src/features/y/ui/y.tsx",
    ])

    expect(missing).toEqual([])
  })
})

type PageStoryMeta = {
  title?: string
  tags?: string[]
  component?: { name: string }
}

/** D-08: título `Screens/<pasta do slice>/<componente exportado>` + autodocs. */
function pageStoryProblems(file: string, meta: PageStoryMeta): string[] {
  const slice = /\/pages\/([^/]+)\/ui\//.exec(file)?.[1]
  const expected = `Screens/${slice}/${meta.component?.name}`
  const problems: string[] = []
  if (meta.title !== expected) {
    problems.push(`${file}: title ${String(meta.title)} != ${expected}`)
  }
  if (!meta.tags?.includes("autodocs")) {
    problems.push(`${file}: missing autodocs tag`)
  }
  return problems
}

describe("pageStoryProblems", () => {
  const file = "/src/pages/not-found/ui/not-found-page.stories.tsx"
  const component = { name: "NotFoundPage" }

  it("accepts the D-08 title with autodocs", () => {
    expect(
      pageStoryProblems(file, {
        title: "Screens/not-found/NotFoundPage",
        tags: ["autodocs"],
        component,
      })
    ).toEqual([])
  })

  it("flags a title with the wrong slice casing", () => {
    expect(
      pageStoryProblems(file, {
        title: "Screens/NotFound/NotFoundPage",
        tags: ["autodocs"],
        component,
      })
    ).toEqual([
      `${file}: title Screens/NotFound/NotFoundPage != Screens/not-found/NotFoundPage`,
    ])
  })

  it("flags a missing autodocs tag", () => {
    expect(
      pageStoryProblems(file, {
        title: "Screens/not-found/NotFoundPage",
        component,
      })
    ).toEqual([`${file}: missing autodocs tag`])
  })
})

describe("page stories of the real tree", () => {
  const modules = import.meta.glob<{ default: PageStoryMeta }>(
    "/src/pages/*/ui/*-page.stories.tsx",
    { eager: true }
  )

  it("checks at least one page story", () => {
    expect(Object.keys(modules).length).toBeGreaterThanOrEqual(1)
  })

  it("gives every page story the D-08 title and autodocs", () => {
    const problems = Object.entries(modules).flatMap(([file, module]) =>
      pageStoryProblems(file, module.default)
    )

    expect(problems).toEqual([])
  })
})

describe("stories coverage of the real tree", () => {
  const files = Object.keys(
    import.meta.glob(["/src/shared/ui/**/*.tsx", "/src/pages/**/*.tsx"])
  ).map((path) => path.slice(1))

  it("has at least one page checked", () => {
    expect(
      files.filter((path) => path.endsWith("-page.tsx")).length
    ).toBeGreaterThanOrEqual(1)
  })

  it("leaves no shared/ui component or page without a story", () => {
    expect(missingStories(files)).toEqual([])
  })
})
