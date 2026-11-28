import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

const IGNORED = [
  /(^|\/)index\.tsx?$/,
  /\.test\.tsx$/,
  /\.stories\.tsx$/,
  /(^|\/)use-[^/]*\.tsx$/,
  /\.d\.ts$/,
]

const WIDGET_UI = /(^|\/)widgets\/[^/]+\/ui\//

function isKitComponent(path: string): boolean {
  if (IGNORED.some((pattern) => pattern.test(path))) return false
  if (!path.endsWith(".tsx")) return false
  return path.includes("shared/ui/") || WIDGET_UI.test(path)
}

function needsStory(path: string): boolean {
  if (isKitComponent(path)) return true
  if (IGNORED.some((pattern) => pattern.test(path))) return false
  return path.includes("pages/") && path.endsWith("-page.tsx")
}

/** Caminhos de componente/página sem `<nome>.stories.tsx` ao lado. */
function missingStories(paths: string[]): string[] {
  const known = new Set(paths)
  return paths
    .filter(needsStory)
    .filter((path) => !known.has(path.replace(/\.tsx$/, ".stories.tsx")))
    .sort()
}

/** Caminhos de shared/ui e widgets/<slice>/ui sem `<nome>.md` ao lado (D-10). */
function missingDocs(paths: string[]): string[] {
  const known = new Set(paths)
  return paths
    .filter(isKitComponent)
    .filter((path) => !known.has(path.replace(/\.tsx$/, ".md")))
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

  it("flags a widgets/<slice>/ui component without a sibling story", () => {
    const missing = missingStories([
      "src/widgets/header/ui/header.tsx",
      "src/widgets/sidebar/ui/sidebar.tsx",
      "src/widgets/sidebar/ui/sidebar.stories.tsx",
    ])

    expect(missing).toEqual(["src/widgets/header/ui/header.tsx"])
  })

  it("does not ask for stories on non-page files outside shared/ui", () => {
    const missing = missingStories([
      "src/pages/x/ui/x-card.tsx",
      "src/features/y/ui/y.tsx",
    ])

    expect(missing).toEqual([])
  })
})

describe("missingDocs", () => {
  it("flags shared/ui and widgets/*/ui components without a sibling .md", () => {
    const missing = missingDocs([
      "src/shared/ui/a/b.tsx",
      "src/widgets/header/ui/header.tsx",
      "src/widgets/header/ui/header.md",
      "src/widgets/sidebar/ui/sidebar.tsx",
    ])

    expect(missing).toEqual([
      "src/shared/ui/a/b.tsx",
      "src/widgets/sidebar/ui/sidebar.tsx",
    ])
  })

  it("accepts components that have a sibling .md", () => {
    const missing = missingDocs([
      "src/shared/ui/a/b.tsx",
      "src/shared/ui/a/b.md",
      "src/widgets/header/ui/header.tsx",
      "src/widgets/header/ui/header.md",
    ])

    expect(missing).toEqual([])
  })

  it("applies the same ignore list as stories", () => {
    const missing = missingDocs([
      "src/shared/ui/index.tsx",
      "src/shared/ui/a/b.test.tsx",
      "src/shared/ui/a/use-b.tsx",
      "src/shared/ui/a/c.stories.tsx",
      "src/shared/ui/a/d.d.ts",
      "src/widgets/header/ui/index.ts",
    ])

    expect(missing).toEqual([])
  })

  it("does not ask for a .md on pages or on slices outside the kit", () => {
    const missing = missingDocs([
      "src/pages/x/ui/x-page.tsx",
      "src/features/y/ui/y.tsx",
    ])

    expect(missing).toEqual([])
  })

  it("keeps requiring the story when only the .md exists", () => {
    const paths = ["src/shared/ui/a/b.tsx", "src/shared/ui/a/b.md"]

    expect(missingDocs(paths)).toEqual([])
    expect(missingStories(paths)).toEqual(["src/shared/ui/a/b.tsx"])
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
    import.meta.glob([
      "/src/shared/ui/**/*.{tsx,md}",
      "/src/widgets/**/*.{tsx,md}",
      "/src/pages/**/*.tsx",
    ])
  ).map((path) => path.slice(1))

  it("has at least one page checked", () => {
    expect(
      files.filter((path) => path.endsWith("-page.tsx")).length
    ).toBeGreaterThanOrEqual(1)
  })

  it("leaves no shared/ui component or page without a story", () => {
    expect(missingStories(files)).toEqual([])
  })

  it("leaves no shared/ui or widgets component without a doc", () => {
    expect(missingDocs(files)).toEqual([])
  })
})

describe("stories coverage glob wiring", () => {
  it("globs shared/ui, widgets and pages, so product widgets reach the guard", () => {
    const source = readFileSync(import.meta.filename, "utf8")
    const globs = /import\.meta\.glob\(\[([^\]]*)\]\)/.exec(source)?.[1] ?? ""

    expect(globs).toContain('"/src/shared/ui/**/*.{tsx,md}"')
    expect(globs).toContain('"/src/widgets/**/*.{tsx,md}"')
    expect(globs).toContain('"/src/pages/**/*.tsx"')
  })
})
