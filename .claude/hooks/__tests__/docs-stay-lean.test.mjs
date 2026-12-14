import { test } from "node:test"
import assert from "node:assert/strict"
import { runHook } from "./run-hook.mjs"

const write = (file_path, content) =>
  runHook("docs-stay-lean", {
    tool_name: "Write",
    tool_input: { file_path, content },
  })

const rationale = "# Decisão\n\n**Alternativas descartadas.** Nenhuma.\n"
const long = `# ADR\n\n${"linha\n".repeat(100)}`

test("an ADR with rationale prose passes", () => {
  assert.equal(write("/x/docs/adr/0001-lib.md", rationale).code, 0)
})

test("an ADR over 80 lines passes", () => {
  assert.equal(write("/x/docs/adr/0002-lib.md", long).code, 0)
})

test("the ADR index README stays under the handbook rule", () => {
  assert.equal(write("/x/docs/adr/README.md", rationale).code, 2)
})

test("a normal handbook under docs/ still blocks rationale prose", () => {
  assert.equal(write("/x/docs/dev/guide.md", rationale).code, 2)
})

test("a normal handbook under docs/ still blocks a new file over 80 lines", () => {
  assert.equal(write("/x/docs/dev/guide.md", long).code, 2)
})
