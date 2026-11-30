import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
const SHIPPED = [".claude/agents", ".agents/skills"]

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })

// GNU mktemp rejects a `-t` template without X's ("too few X's"); BSD rejects text after them.
const mktempCalls = (text) => [
  ...text.matchAll(/mktemp\b([^)`\n]*)\)?(\.\w+)?/g),
]

test("shipped agents and skills call mktemp with a template that works on GNU and BSD", () => {
  const offenders = []
  for (const dir of SHIPPED) {
    for (const file of walk(join(root, dir)).filter((f) => f.endsWith(".md"))) {
      for (const [call, args, suffix] of mktempCalls(
        readFileSync(file, "utf8")
      )) {
        const noX = / -t\b/.test(` ${args}`) && !/XXXXXX/.test(args)
        if (noX || suffix)
          offenders.push(`${file.slice(root.length + 1)}: ${call}`)
      }
    }
  }
  assert.deepEqual(offenders, [])
})
