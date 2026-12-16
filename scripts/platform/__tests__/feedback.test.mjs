import assert from "node:assert/strict"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { run } from "../cli.mjs"
import {
  classifyPath,
  feedbackCommand,
  githubRepoOf,
} from "../lib/commands/feedback.mjs"
import { EXIT_CODES } from "../lib/exit-codes.mjs"

function makeChild({
  withAnswers = true,
  withLock = true,
  source = "gh:acme/platform-template",
} = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "feedback-child-"))
  if (withAnswers) {
    writeFileSync(
      path.join(dir, ".copier-answers.yml"),
      `_src_path: ${source}\n_commit: v2.1.0\n`,
      "utf8"
    )
  }
  if (withLock) {
    writeFileSync(
      path.join(dir, ".platform-modules.lock"),
      JSON.stringify({ modules: { tag: { version: "1.2.0", files: [] } } }),
      "utf8"
    )
  }
  return dir
}

function writeDraft(dir, overrides = {}) {
  const {
    title = "Outbox retry loses the actor context",
    type = "bug",
    area = "kernel-api",
    paths = ["apps/api/src/shared/outbox/outbox.service.ts"],
    body = "## What\nDetail.\n\n## Evidence\nSnippet.\n\n## Suggested fix\nIdea.\n",
  } = overrides
  mkdirSync(path.join(dir, ".platform-feedback"), { recursive: true })
  const file = path.join(dir, ".platform-feedback", "draft.md")
  const frontmatter = [
    `title: ${title}`,
    `type: ${type}`,
    `area: ${area}`,
    "paths:",
    ...paths.map((p) => `  - ${p}`),
  ]
  writeFileSync(file, `---\n${frontmatter.join("\n")}\n---\n\n${body}`, "utf8")
  return file
}

async function captureOutput(streamName, fn) {
  const stream = process[streamName]
  const original = stream.write.bind(stream)
  let output = ""
  stream.write = (chunk) => {
    output += chunk
    return true
  }
  try {
    const result = await fn()
    return { result, output }
  } finally {
    stream.write = original
  }
}

test("rascunho válido: compõe corpo carimbado e imprime gh + URL", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const { result, output } = await captureOutput("stdout", () =>
    feedbackCommand({ draftPath: draft, cwd: dir })
  )

  assert.equal(result, EXIT_CODES.OK)
  assert.match(
    output,
    /gh issue create --repo acme\/platform-template --title 'Outbox retry loses the actor context'/
  )
  assert.match(
    output,
    /https:\/\/github\.com\/acme\/platform-template\/issues\/new\?title=/
  )

  const issue = readFileSync(
    path.join(dir, ".platform-feedback", "draft.issue.md"),
    "utf8"
  )
  assert.match(issue, /## What/)
  assert.match(issue, /installed `v2\.1\.0`/)
  assert.match(issue, /- modules: tag@1\.2\.0/)
  assert.match(
    issue,
    /- paths: `apps\/api\/src\/shared\/outbox\/outbox\.service\.ts`/
  )
})

test("registrado no cli: run(['feedback', ...]) chega ao comando", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const { result } = await captureOutput("stdout", () =>
    run(["feedback", draft], { cwd: dir })
  )
  assert.equal(result, EXIT_CODES.OK)
})

test("--json: estrutura estável para o agente", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const { result, output } = await captureOutput("stdout", () =>
    feedbackCommand({ draftPath: draft, options: { json: true }, cwd: dir })
  )

  assert.equal(result, EXIT_CODES.OK)
  const parsed = JSON.parse(output)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.repo, "acme/platform-template")
  assert.equal(parsed.template.commit, "v2.1.0")
  assert.match(
    parsed.ghCommand,
    /gh issue create --repo acme\/platform-template/
  )
  assert.match(parsed.url, /issues\/new\?title=/)
  assert.equal(
    parsed.outFile,
    path.join(".platform-feedback", "draft.issue.md")
  )
})

test("caminho de negócio do produto é bloqueado", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir, {
    paths: ["apps/api/src/modules/billing/billing.service.ts"],
  })
  const { result, output } = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: draft, cwd: dir })
  )

  assert.equal(result, EXIT_CODES.FEEDBACK_BLOCKED)
  assert.match(
    output,
    /fora do escopo da plataforma: apps\/api\/src\/modules\/billing/
  )
  assert.equal(
    existsSync(path.join(dir, ".platform-feedback", "draft.issue.md")),
    false
  )
})

test("entrada instalada no lock passa; area catalog/<entry> sem lock é bloqueada", async () => {
  const dir = makeChild()
  const installed = writeDraft(dir, {
    area: "catalog/tag",
    paths: ["apps/api/src/modules/tag/api/tag.controller.ts"],
  })
  const ok = await captureOutput("stdout", () =>
    feedbackCommand({ draftPath: installed, cwd: dir })
  )
  assert.equal(ok.result, EXIT_CODES.OK)

  const notInstalled = writeDraft(dir, {
    area: "catalog/identity",
    paths: ["apps/api/src/modules/identity/api/identity.controller.ts"],
  })
  const blocked = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: notInstalled, cwd: dir })
  )
  assert.equal(blocked.result, EXIT_CODES.FEEDBACK_BLOCKED)
  assert.match(blocked.output, /entrada não instalada neste produto/)
})

test("segredo no corpo é bloqueado com a linha", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir, {
    body: `## What\nx\n\n## Evidence\nghp_${"a".repeat(24)}\n\n## Suggested fix\ny\n`,
  })
  const { result, output } = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: draft, cwd: dir })
  )

  assert.equal(result, EXIT_CODES.FEEDBACK_BLOCKED)
  assert.match(output, /possível segredo na linha \d+ \(token GitHub\)/)
})

function writeIdentityAnswers(dir) {
  writeFileSync(
    path.join(dir, ".copier-answers.yml"),
    [
      "_src_path: gh:acme/platform-template",
      "_commit: v2.1.0",
      "project_name: Lumenpay",
      "project_slug: lumenpay",
      "github_org: acme",
      "root_domain: example.com",
      "",
    ].join("\n"),
    "utf8"
  )
}

test("identidade do produto no rascunho é bloqueada; default e org não", async () => {
  const dir = makeChild()
  writeIdentityAnswers(dir)
  const leaky = writeDraft(dir, {
    body: "## What\nNo checkout do Lumenpay o retry duplica.\n\n## Evidence\nx\n\n## Suggested fix\ny\n",
  })
  const blocked = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: leaky, cwd: dir })
  )
  assert.equal(blocked.result, EXIT_CODES.FEEDBACK_BLOCKED)
  assert.match(
    blocked.output,
    /identidade do produto na linha \d+ \(«Lumenpay»/
  )

  const clean = writeDraft(dir, {
    body: "## What\nhttps://github.com/acme/platform-template e example.com\n\n## Evidence\nx\n\n## Suggested fix\ny\n",
  })
  const passed = await captureOutput("stdout", () =>
    feedbackCommand({ draftPath: clean, cwd: dir })
  )
  assert.equal(passed.result, EXIT_CODES.OK)
})

function stubExec(response = { status: 0, stdout: "", stderr: "" }) {
  const calls = []
  const exec = (command, args) => {
    const bodyFile = args[args.indexOf("--body-file") + 1]
    calls.push({ command, args, body: readFileSync(bodyFile, "utf8") })
    return response
  }
  return { exec, calls }
}

test("--submit abre a issue upstream com o corpo carimbado", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const { exec, calls } = stubExec({
    status: 0,
    stdout: "https://github.com/acme/platform-template/issues/7\n",
    stderr: "",
  })
  const { result, output } = await captureOutput("stdout", () =>
    feedbackCommand({
      draftPath: draft,
      options: { submit: true },
      cwd: dir,
      exec,
    })
  )

  assert.equal(result, EXIT_CODES.OK)
  assert.equal(output, "https://github.com/acme/platform-template/issues/7\n")
  assert.equal(calls.length, 1)
  const outFile = path.join(dir, ".platform-feedback", "draft.issue.md")
  assert.match(calls[0].body, /filed automatically by an agent/)
  assert.deepEqual(calls[0], {
    body: calls[0].body,
    command: "gh",
    args: [
      "issue",
      "create",
      "--repo",
      "acme/platform-template",
      "--title",
      "Outbox retry loses the actor context",
      "--body-file",
      outFile,
    ],
  })
})

test("--submit com sucesso apaga o rascunho e o .issue.md", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const outFile = path.join(dir, ".platform-feedback", "draft.issue.md")
  const { exec } = stubExec({
    status: 0,
    stdout: "https://github.com/acme/platform-template/issues/7\n",
    stderr: "",
  })
  const { result, output } = await captureOutput("stderr", () =>
    feedbackCommand({
      draftPath: draft,
      options: { submit: true },
      cwd: dir,
      exec,
    })
  )

  assert.equal(result, EXIT_CODES.OK)
  assert.equal(existsSync(draft), false)
  assert.equal(existsSync(outFile), false)
  assert.match(output, /issue aberta no upstream; rascunho removido/)
})

test("--submit --comment com sucesso também apaga; --json lista o que saiu", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const { exec } = stubExec({
    status: 0,
    stdout:
      "https://github.com/acme/platform-template/issues/42#issuecomment-1\n",
    stderr: "",
  })
  const { result, output } = await captureOutput("stdout", () =>
    run(["feedback", "--submit", draft, "--comment", "42", "--json"], {
      cwd: dir,
      exec,
    })
  )

  assert.equal(result, EXIT_CODES.OK)
  const report = JSON.parse(output)
  assert.equal(
    report.url,
    "https://github.com/acme/platform-template/issues/42#issuecomment-1"
  )
  assert.deepEqual(report.removed, [
    path.join(".platform-feedback", "draft.md"),
    path.join(".platform-feedback", "draft.issue.md"),
  ])
  assert.equal(existsSync(draft), false)
})

test("--submit com gh falhando mantém o rascunho e o .issue.md", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const outFile = path.join(dir, ".platform-feedback", "draft.issue.md")
  const { exec } = stubExec({ status: 1, stdout: "", stderr: "HTTP 502" })
  const { result } = await captureOutput("stderr", () =>
    feedbackCommand({
      draftPath: draft,
      options: { submit: true },
      cwd: dir,
      exec,
    })
  )

  assert.equal(result, EXIT_CODES.FEEDBACK_SUBMIT_FAILED)
  assert.equal(existsSync(draft), true)
  assert.equal(existsSync(outFile), true)
})

test("--submit --comment <n> comenta na issue equivalente em vez de abrir outra", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const { exec, calls } = stubExec({
    status: 0,
    stdout:
      "https://github.com/acme/platform-template/issues/42#issuecomment-1\n",
    stderr: "",
  })
  const { result } = await captureOutput("stdout", () =>
    run(["feedback", "--submit", draft, "--comment", "42"], { cwd: dir, exec })
  )

  assert.equal(result, EXIT_CODES.OK)
  assert.deepEqual(calls[0].args.slice(0, 5), [
    "issue",
    "comment",
    "42",
    "--repo",
    "acme/platform-template",
  ])
})

test("--submit: rascunho bloqueado nunca chega ao gh; gh falhando não envia nada", async () => {
  const dir = makeChild()
  const leaky = writeDraft(dir, {
    body: `## What\nx\n\n## Evidence\nghp_${"a".repeat(24)}\n\n## Suggested fix\ny\n`,
  })
  const blocked = stubExec()
  const first = await captureOutput("stderr", () =>
    feedbackCommand({
      draftPath: leaky,
      options: { submit: true },
      cwd: dir,
      exec: blocked.exec,
    })
  )
  assert.equal(first.result, EXIT_CODES.FEEDBACK_BLOCKED)
  assert.equal(blocked.calls.length, 0)

  const draft = writeDraft(dir)
  const failing = stubExec({
    status: 1,
    stdout: "",
    stderr: "gh: not logged in",
  })
  const second = await captureOutput("stderr", () =>
    feedbackCommand({
      draftPath: draft,
      options: { submit: true },
      cwd: dir,
      exec: failing.exec,
    })
  )
  assert.equal(second.result, EXIT_CODES.FEEDBACK_SUBMIT_FAILED)
  assert.match(second.output, /gh: not logged in/)
  assert.match(second.output, /nada enviado/)
})

test("--comment sem --submit ou sem número: usage", async () => {
  const dir = makeChild()
  const draft = writeDraft(dir)
  const { result } = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: draft, options: { comment: "42" }, cwd: dir })
  )
  assert.equal(result, EXIT_CODES.USAGE_ERROR)
})

test("frontmatter ausente ou incompleto é bloqueado", async () => {
  const dir = makeChild()
  const file = path.join(dir, "draft.md")
  writeFileSync(file, "## What\nsem frontmatter\n", "utf8")
  const missing = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: file, cwd: dir })
  )
  assert.equal(missing.result, EXIT_CODES.FEEDBACK_BLOCKED)
  assert.match(missing.output, /frontmatter YAML ausente/)

  const badType = writeDraft(dir, { type: "feature" })
  const typed = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: badType, cwd: dir })
  )
  assert.equal(typed.result, EXIT_CODES.FEEDBACK_BLOCKED)
  assert.match(typed.output, /type inválido/)
})

test("no repositório do template o fluxo aponta para PR + tag", async () => {
  const dir = makeChild({ withAnswers: false, withLock: false })
  writeFileSync(path.join(dir, "TEMPLATE.md"), "# platform-template\n", "utf8")
  const { result, output } = await captureOutput("stderr", () =>
    feedbackCommand({ draftPath: "x.md", cwd: dir })
  )

  assert.equal(result, EXIT_CODES.USAGE_ERROR)
  assert.match(output, /repositório do template/)
})

test("sem rascunho: usage", async () => {
  const dir = makeChild()
  const { result, output } = await captureOutput("stderr", () =>
    feedbackCommand({ cwd: dir })
  )
  assert.equal(result, EXIT_CODES.USAGE_ERROR)
  assert.match(output, /uso: pnpm platform feedback/)
})

test("classifyPath espelha a tabela de ownership", () => {
  const lock = new Set(["tag"])
  assert.equal(classifyPath("apps/api/src/shared/tx/tx.ts", lock).ok, true)
  assert.equal(classifyPath("docs/arch/back.md", lock).ok, true)
  for (const kernelDbFile of [
    "apps/api/src/db/check-journal.ts",
    "apps/api/src/db/generate-product.ts",
    "apps/api/drizzle.config.ts",
  ]) {
    assert.equal(classifyPath(kernelDbFile, lock).ok, true, kernelDbFile)
  }
  assert.equal(classifyPath("apps/api/src/db/schema.ts", lock).ok, false)
  assert.equal(
    classifyPath(".agents/skills/backend-architecture/SKILL.md", lock).ok,
    true
  )
  assert.equal(classifyPath(".ca-plans/DECISIONS.md", lock).ok, false)
  assert.equal(
    classifyPath(".ca-plans/DECISIONS.md", lock).reason,
    "decisões e specs são do produto"
  )
  assert.equal(classifyPath("README.md", lock).ok, false)
  assert.equal(
    classifyPath(
      "apps/api/drizzle/migrations/0001_kernel_outbox_notify.sql",
      lock
    ).ok,
    true
  )
  assert.equal(
    classifyPath("apps/api/drizzle/migrations/1000_bookings.sql", lock).ok,
    false
  )
  assert.equal(
    classifyPath("apps/web/src/entities/tag/react/use-tags.ts", lock).ok,
    true
  )
  assert.equal(classifyPath(".specs/features/x/spec.md", lock).ok, false)
})

test("githubRepoOf entende gh:, https e git@", () => {
  assert.equal(
    githubRepoOf("gh:acme/platform-template"),
    "acme/platform-template"
  )
  assert.equal(
    githubRepoOf("https://github.com/acme/platform-template.git"),
    "acme/platform-template"
  )
  assert.equal(
    githubRepoOf("git@github.com:acme/platform-template.git"),
    "acme/platform-template"
  )
  assert.equal(githubRepoOf("/um/caminho/local"), undefined)
})

test("classifyPath accepts every platform-owned path of the ownership table", () => {
  const table = readFileSync(
    new URL("../../../docs/dev/template.md", import.meta.url),
    "utf8"
  )
  const lock = new Set()
  const rejected = []
  let checked = 0
  for (const line of table.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim())
    // | layer | owner | where |
    // Mixed rows ("platform (mechanism) / product (routes)") are not wholly platform.
    if (cells.length < 4 || cells[2] !== "platform") continue
    for (const [, token] of (cells[3] ?? "").matchAll(/`([^`]+)`/g)) {
      if (/[<{(]/.test(token) || token.includes("drizzle")) continue
      // Not repo-rooted (`src/shared/**`, `0001_*`), or a Next route folder that
      // also holds the product's pages (`apps/web/app/<route>/page.tsx`).
      if (!token.includes("/") || token.startsWith("src/")) continue
      if (token === "apps/web/app/**") continue
      const sample = token
        .replace("apps/*/", "apps/web/")
        .replace(/\/\*\*$/, "/sample.ts")
        .replace(/\*/g, "sample")
      checked += 1
      if (!classifyPath(sample, lock).ok) rejected.push(token)
    }
  }
  assert.ok(checked > 10, "the ownership table must yield platform paths")
  assert.deepEqual(rejected, [])
})
