import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import {
  makeFixtureRepo,
  removeFixtureRepo,
  runHook,
  uniqueSessionId,
} from "./run-hook.mjs"

let fixture
const sessions = []

before(() => {
  fixture = makeFixtureRepo()
  mkdirSync(join(fixture, ".agents/skills/backend-architecture"), {
    recursive: true,
  })
  writeFileSync(
    join(fixture, ".agents/skills/backend-architecture/SKILL.md"),
    "line\n".repeat(49)
  )
})

after(() => {
  removeFixtureRepo(fixture)
  for (const session of sessions) {
    for (const agent of ["main", "agent-a", "agent-b"]) {
      for (const skill of ["backend-architecture", "frontend-architecture"]) {
        rmSync(
          join(
            tmpdir(),
            `platform-backend-protocol-${session}-${agent}-${skill}`
          ),
          { force: true }
        )
      }
    }
  }
})

function session() {
  const id = uniqueSessionId("bp")
  sessions.push(id)
  return id
}

const handbook = () =>
  join(fixture, ".agents/skills/backend-architecture/SKILL.md")
const modFile = (rest) => join(fixture, "apps/api/src/modules/billing", rest)

function mark(sid, toolInput, extra = {}) {
  return runHook(
    "backend-protocol",
    { session_id: sid, tool_input: toolInput, ...extra },
    { args: ["mark"] }
  )
}

function gate(sid, toolInput, extra = {}, env = {}) {
  return runHook(
    "backend-protocol",
    { session_id: sid, tool_input: toolInput, ...extra },
    { args: ["gate"], env }
  )
}

function marked() {
  const sid = session()
  mark(sid, { skill: "backend-architecture" })
  return sid
}

function writeRule(file, content) {
  const sid = marked()
  return gate(sid, { file_path: file, content })
}

test("no marker blocks an apps/api edit and recommends the Skill tool", () => {
  const { code, stderr } = gate(session(), {
    file_path: modFile("domain/x.ts"),
    content: "export {}\n",
  })
  assert.equal(code, 2)
  assert.match(stderr, /Skill/)
  assert.match(stderr, /backend-architecture/)
})

test("a whole Read of the handbook marks the agent", () => {
  const sid = session()
  mark(sid, { file_path: handbook() })
  const { code } = gate(sid, {
    file_path: modFile("domain/x.ts"),
    content: "export {}\n",
  })
  assert.equal(code, 0)
})

test("a ranged Read does not mark", () => {
  const sid = session()
  mark(sid, { file_path: handbook(), limit: 10 })
  const { code } = gate(sid, {
    file_path: modFile("domain/x.ts"),
    content: "export {}\n",
  })
  assert.equal(code, 2)
})

test("a Read with offset past the first line does not mark", () => {
  const sid = session()
  mark(sid, { file_path: handbook(), offset: 20 })
  assert.equal(
    gate(sid, { file_path: modFile("domain/x.ts"), content: "" }).code,
    2
  )
})

test("a namespaced Skill call marks", () => {
  const sid = session()
  mark(sid, { skill: "plugin:backend-architecture" })
  assert.equal(
    gate(sid, { file_path: modFile("domain/x.ts"), content: "" }).code,
    0
  )
})

test("a marker of agent A satisfies neither agent B nor main", () => {
  const sid = session()
  mark(sid, { skill: "backend-architecture" }, { agent_id: "agent-a" })
  const target = { file_path: modFile("domain/x.ts"), content: "" }
  assert.equal(gate(sid, target, { agent_id: "agent-a" }).code, 0)
  assert.equal(gate(sid, target, { agent_id: "agent-b" }).code, 2)
  assert.equal(gate(sid, target).code, 2)
})

test("reset clears the main marker", () => {
  const sid = marked()
  const target = { file_path: modFile("domain/x.ts"), content: "" }
  assert.equal(gate(sid, target).code, 0)
  runHook("backend-protocol", { session_id: sid }, { args: ["reset"] })
  assert.equal(gate(sid, target).code, 2)
})

test("generated files are blocked even with a marker", () => {
  const sid = marked()
  for (const rel of ["platform-modules.ts", "db/platform-schema.ts"]) {
    const { code, stderr } = gate(sid, {
      file_path: join(fixture, "apps/api/src", rel),
      content: "export {}\n",
    })
    assert.equal(code, 2)
    assert.match(stderr, /generated/)
  }
})

test("out-of-scope files pass without a marker", () => {
  for (const file of ["apps/web/src/a.ts", "docs/a.md", "apps/api/src/a.md"]) {
    assert.equal(
      gate(session(), { file_path: join(fixture, file), content: "x" }).code,
      0
    )
  }
})

test("test files and non-ts files pass without a marker", () => {
  const content = 'import { z } from "zod"\nconsole.log(1)\n'
  for (const rest of [
    "domain/x.spec.ts",
    "domain/x-spec.ts",
    "domain/x.test.ts",
    "testing/helper.ts",
    "test/helper.ts",
    "infrastructure/migrations/0001.sql",
    "infrastructure/seed.json",
  ]) {
    const file = modFile(rest)
    assert.equal(gate(session(), { file_path: file, content }).code, 0, rest)
    assert.equal(gate(marked(), { file_path: file, content }).code, 0, rest)
  }
})

test("domain-framework-import blocks zod in domain, allows a domain-relative import", () => {
  const file = modFile("domain/x.ts")
  const bad = writeRule(file, 'import { z } from "zod"\n')
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /domain-framework-import \(Golden Rule 4\)/)
  assert.match(bad.stderr, /x\.ts:1 /)
  assert.equal(
    writeRule(file, 'import { Money } from "./value-objects/money"\n').code,
    0
  )
})

test("layer-crossing blocks application to infrastructure, allows infrastructure/events", () => {
  const file = modFile("application/use-cases/a.ts")
  const bad = writeRule(file, 'import { R } from "../../infrastructure/r"\n')
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /layer-crossing/)
  assert.equal(
    writeRule(file, 'import { E } from "../../infrastructure/events/e"\n').code,
    0
  )
})

test("layer-crossing blocks api value import of an entity, allows import type", () => {
  const file = modFile("api/controllers/c.ts")
  assert.equal(
    writeRule(file, 'import { Inv } from "../../domain/entities/inv"\n').code,
    2
  )
  assert.equal(
    writeRule(file, 'import type { Inv } from "../../domain/entities/inv"\n')
      .code,
    0
  )
  assert.equal(
    writeRule(file, 'import { type Inv } from "../../domain/entities/inv"\n')
      .code,
    0
  )
})

test("layer-crossing blocks infrastructure to application", () => {
  assert.equal(
    writeRule(
      modFile("infrastructure/a.ts"),
      'import { U } from "../application/u"\n'
    ).code,
    2
  )
})

test("cross-module-deep-import blocks a deep import, allows facades", () => {
  const file = modFile("application/use-cases/a.ts")
  const bad = writeRule(
    file,
    'import { R } from "src/modules/other/domain/entities/r"\n'
  )
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /cross-module-deep-import \(Golden Rule 2\)/)
  assert.equal(
    writeRule(file, 'import { F } from "src/modules/other/api/facades/f"\n')
      .code,
    0
  )
  assert.equal(
    writeRule(file, 'import { O } from "src/modules/billing/domain/o"\n').code,
    0
  )
})

test("shared-imports-modules blocks even a type import", () => {
  const file = join(fixture, "apps/api/src/shared/kernel/a.ts")
  const bad = writeRule(
    file,
    'import type { X } from "../../modules/billing/api/facades/x"\n'
  )
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /shared-imports-modules \(RULE A\)/)
  assert.equal(writeRule(file, 'import { y } from "./y"\n').code, 0)
})

test("root-connection blocks DRIZZLE, allows DrizzleExecutor type", () => {
  const file = modFile("infrastructure/a.repository.ts")
  assert.equal(
    writeRule(
      file,
      'import { DRIZZLE } from "src/shared/db/drizzle.provider"\n'
    ).code,
    2
  )
  assert.equal(
    writeRule(
      file,
      'import type { DrizzleExecutor } from "src/shared/db/drizzle.provider"\n'
    ).code,
    0
  )
})

test("console blocks console.log", () => {
  const bad = writeRule(modFile("application/a.ts"), "console.log(1)\n")
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /console \(Golden Rule 7\)/)
  assert.equal(
    writeRule(modFile("application/a.ts"), "// console.log(1)\n").code,
    0
  )
})

test("direct-emit blocks EventEmitter2, allows OnEvent", () => {
  const file = modFile("application/a.ts")
  assert.equal(
    writeRule(file, 'import { EventEmitter2 } from "@nestjs/event-emitter"\n')
      .code,
    2
  )
  assert.equal(
    writeRule(file, 'import { OnEvent } from "@nestjs/event-emitter"\n').code,
    0
  )
})

test("result-either blocks Result<T>, allows plain types", () => {
  const file = modFile("application/a.ts")
  assert.equal(writeRule(file, "export type A = Result<string>\n").code, 2)
  assert.equal(writeRule(file, "export type A = ResultRow<string>\n").code, 0)
})

test("forward-ref blocks forwardRef(", () => {
  assert.equal(
    writeRule(modFile("api/a.ts"), "const a = forwardRef(() => B)\n").code,
    2
  )
})

test("repository-tx-param blocks a tx parameter, allows the injected manager", () => {
  const file = modFile("infrastructure/a.repository.ts")
  assert.equal(writeRule(file, "async save(a: A, tx: DrizzleTx) {}\n").code, 2)
  assert.equal(
    writeRule(file, "constructor(private readonly tx: TransactionManager) {}\n")
      .code,
    0
  )
})

test("use-case-tx-decorator blocks an undecorated use case, accepts NonTransactional with a reason, rejects txManager.run", () => {
  const file = modFile("application/use-cases/do.use-case.ts")
  const body = (decorator) => `@UseCase("x")\n${decorator}export class Do {}\n`
  assert.equal(writeRule(file, body("")).code, 2)
  assert.equal(
    writeRule(file, body("this.txManager.run(() => fn())\n")).code,
    2
  )
  assert.equal(writeRule(file, body("@NonTransactional()\n")).code, 2)
  assert.equal(writeRule(file, body('@NonTransactional("pure")\n')).code, 0)
  assert.equal(writeRule(file, body("@Transactional()\n")).code, 0)
})

test("an Edit on a file with an existing violation passes when it adds no new hit", () => {
  const file = join(fixture, "apps/api/src/modules/billing/application/old.ts")
  mkdirSync(join(fixture, "apps/api/src/modules/billing/application"), {
    recursive: true,
  })
  writeFileSync(file, "console.log(1)\nexport const a = 1\n")
  const sid = marked()
  const ok = gate(sid, {
    file_path: file,
    old_string: "export const a = 1",
    new_string: "export const a = 2",
  })
  assert.equal(ok.code, 0)
  const bad = gate(sid, {
    file_path: file,
    old_string: "export const a = 1",
    new_string: "export const a = 2\nconsole.log(2)",
  })
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /old\.ts:3 /)
})

test("MultiEdit applies edits in order against the current file", () => {
  const file = join(
    fixture,
    "apps/api/src/modules/billing/application/multi.ts"
  )
  writeFileSync(file, "export const a = 1\nexport const b = 1\n")
  const sid = marked()
  const { code, stderr } = gate(sid, {
    file_path: file,
    edits: [
      { old_string: "a = 1", new_string: "a = 2" },
      { old_string: "b = 1", new_string: "b = forwardRef(x)" },
    ],
  })
  assert.equal(code, 2)
  assert.match(stderr, /multi\.ts:2 — forward-ref/)
})

test("catalog layer detection with and without a variant", () => {
  const bad = 'import { z } from "zod"\n'
  assert.equal(
    writeRule(join(fixture, "catalog/tag/api/domain/a.ts"), bad).code,
    2
  )
  assert.equal(
    writeRule(join(fixture, "catalog/ident/single/api/domain/a.ts"), bad).code,
    2
  )
  assert.equal(
    writeRule(join(fixture, "catalog/ident/single/api/api/a.ts"), bad).code,
    0
  )
  assert.equal(
    writeRule(
      join(fixture, "catalog/tag/api/api/controllers/x.ts"),
      'import { R } from "../../infrastructure/r"\n'
    ).code,
    2
  )
})

test("catalog edits need the marker too", () => {
  assert.equal(
    gate(session(), {
      file_path: join(fixture, "catalog/tag/api/domain/a.ts"),
      content: "",
    }).code,
    2
  )
})

test("backslash paths are normalized", () => {
  const sid = session()
  const { code } = gate(sid, {
    file_path: "C:\\repo\\apps\\api\\src\\modules\\billing\\domain\\x.ts",
    content: "",
  })
  assert.equal(code, 2)
})

test("PLATFORM_BACKEND_PROTOCOL_OFF=1 disables the gate", () => {
  const { code } = gate(
    session(),
    { file_path: modFile("domain/x.ts"), content: "" },
    {},
    { PLATFORM_BACKEND_PROTOCOL_OFF: "1" }
  )
  assert.equal(code, 0)
})

test("malformed input exits 0", () => {
  const { code } = runHook("backend-protocol", "not json", { args: ["gate"] })
  assert.equal(code, 0)
})

const webFile = (app, rest) => join(fixture, "apps", app, "src", rest)

test("a production web edit is blocked until frontend-architecture is loaded", () => {
  for (const app of ["web-vite", "web-next"]) {
    const sid = session()
    const target = {
      file_path: webFile(app, "features/x/ui/x.tsx"),
      content: "",
    }
    const blocked = gate(sid, target)
    assert.equal(blocked.code, 2)
    assert.match(blocked.stderr, /frontend-architecture/)

    mark(sid, { skill: "backend-architecture" })
    assert.equal(
      gate(sid, target).code,
      2,
      "the backend marker does not open the web"
    )

    mark(sid, { skill: "frontend-architecture" })
    assert.equal(gate(sid, target).code, 0)
  }
})

test("web tests, stories, generated and declaration files are free", () => {
  const sid = session()
  for (const rest of [
    "features/x/ui/x.test.tsx",
    "features/x/ui/x.stories.tsx",
    "features/x/__tests__/x.ts",
    "shared/generated/x.ts",
    "types.d.ts",
    "features/x/readme.md",
  ]) {
    assert.equal(
      gate(sid, { file_path: webFile("web-vite", rest), content: "" }).code,
      0,
      rest
    )
  }
})

test("the frontend marker does not open the backend and reset drops both", () => {
  const sid = session()
  mark(sid, { skill: "frontend-architecture" })
  const api = { file_path: modFile("domain/x.ts"), content: "export {}\n" }
  assert.equal(gate(sid, api).code, 2)
  mark(sid, { skill: "backend-architecture" })
  runHook("backend-protocol", { session_id: sid }, { args: ["reset"] })
  const web = { file_path: webFile("web-next", "app/x.tsx"), content: "" }
  assert.equal(gate(sid, web).code, 2)
  assert.equal(gate(sid, api).code, 2)
})

test("an input without session_id never gates", () => {
  const { code } = runHook(
    "backend-protocol",
    { tool_input: { file_path: modFile("domain/x.ts"), content: "" } },
    { args: ["gate"] }
  )
  assert.equal(code, 0)
})
