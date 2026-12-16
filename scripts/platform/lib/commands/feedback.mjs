import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { parse as parseYaml } from "yaml"
import { expandGitShorthand } from "../catalog-source.mjs"
import { EXIT_CODES } from "../exit-codes.mjs"
import { readLock } from "../lock.mjs"
import { readTemplateOrigin } from "../template-version.mjs"

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/
const TYPES = new Set(["bug", "improvement"])
const BASE_AREAS = new Set([
  "kernel-api",
  "kernel-web",
  "harness",
  "docs",
  "ci-infra",
])
const CATALOG_AREA_RE = /^catalog\/[a-z][a-z0-9-]*$/
const MAX_TITLE = 120
const MAX_URL = 7500

// Espelho da tabela de ownership de docs/dev/template.md: só o que é da plataforma
// pode subir como issue; o código de negócio do produto nunca sai do repositório.
const PLATFORM_PREFIXES = [
  "apps/api/src/shared/",
  "apps/api/test/",
  "apps/api/src/openapi/",
  "apps/api/vitest.",
  "apps/web/src/app/",
  "apps/web/src/shared/",
  "packages/",
  "scripts/",
  ".claude/",
  ".agents/",
  ".github/",
  "docs/",
]
const PLATFORM_FILES = new Set([
  "AGENTS.md",
  "apps/api/Dockerfile",
  // Arquivos do kernel em apps/api/src/db: a pasta inteira não entra, porque o
  // `schema.ts` dela é do produto.
  "apps/api/drizzle.config.ts",
  "apps/api/src/main.ts",
  "apps/api/src/modules/module-boundaries.spec.ts",
  "apps/api/src/db/check-journal.ts",
  "apps/api/src/db/check-journal.spec.ts",
  "apps/api/src/db/generate-product.ts",
  "apps/api/src/db/generate-product.spec.ts",
  "apps/api/src/db/migration-ranges.ts",
  "apps/web/Dockerfile",
  "docker-compose.yml",
  "turbo.json",
  "lefthook.yml",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  "vitest.config.mts",
  "vitest.coverage.mts",
  "vitest.integration.mts",
])
const PRODUCT_PREFIXES = [".ca-plans/", ".specs/"]
const KERNEL_MIGRATION_RE = /^apps\/api\/drizzle\/migrations\/\d{4}_kernel_/
const MODULE_PATH_RE =
  /^apps\/(?:api\/src\/modules|web\/src\/entities)\/([^/]+)\//

const SECRET_PATTERNS = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, label: "chave privada" },
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: "AWS access key" },
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, label: "token GitHub" },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, label: "token Slack" },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./, label: "JWT" },
  {
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^@\s]+@/i,
    label: "URL com credencial embutida",
  },
  {
    re: /\b(?:senha|password|secret|token|api[_-]?key)\b\s*[:=]\s*["'][^"']{6,}/i,
    label: "atribuição de segredo",
  },
]

// O upstream é público e o envio pode ser automático (`--submit`): o nome, o slug, o
// repositório e o domínio do produto nunca saem no rascunho. `github_org` fica de fora:
// pode ser a mesma org do `_src_path`, e aí bloquearia todo link para o upstream.
const IDENTITY_KEYS = [
  "project_name",
  "project_slug",
  "github_repo",
  "root_domain",
  "app_domain",
]
const IDENTITY_DEFAULTS = new Set(["example.com", "app.example.com"])
const IDENTITY_MIN_LENGTH = 4

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export function readProductIdentity(answersPath) {
  if (!existsSync(answersPath)) return []
  let answers
  try {
    answers = parseYaml(readFileSync(answersPath, "utf8"))
  } catch {
    return []
  }
  if (answers === null || typeof answers !== "object") return []
  const values = new Set()
  for (const key of IDENTITY_KEYS) {
    const value = answers[key]
    if (typeof value !== "string") continue
    const trimmed = value.trim()
    if (trimmed.length < IDENTITY_MIN_LENGTH) continue
    if (IDENTITY_DEFAULTS.has(trimmed.toLowerCase())) continue
    values.add(trimmed)
  }
  return [...values]
}

export function scanIdentity(md, identity) {
  const hits = []
  md.split(/\r?\n/).forEach((line, index) => {
    const found = identity.find((value) =>
      new RegExp(
        `(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`,
        "iu"
      ).test(line)
    )
    if (found) hits.push({ line: index + 1, value: found })
  })
  return hits
}

export function classifyPath(rawPath, lockModules) {
  const clean = rawPath.replace(/^\.\//, "")
  if (PRODUCT_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
    return { ok: false, reason: "decisões e specs são do produto" }
  }
  if (clean === "README.md") {
    return { ok: false, reason: "o README é do produto" }
  }
  if (clean.startsWith("apps/api/drizzle/migrations/")) {
    if (KERNEL_MIGRATION_RE.test(clean)) return { ok: true }
    return {
      ok: false,
      reason: "migração do produto (só NNNN_kernel_* é da plataforma)",
    }
  }
  if (
    PLATFORM_PREFIXES.some((prefix) => clean.startsWith(prefix)) ||
    PLATFORM_FILES.has(clean)
  ) {
    return { ok: true }
  }
  const moduleMatch = MODULE_PATH_RE.exec(clean)
  if (moduleMatch) {
    if (lockModules.has(moduleMatch[1]))
      return { ok: true, entry: moduleMatch[1] }
    return {
      ok: false,
      reason: "módulo de negócio do produto (fora do .platform-modules.lock)",
    }
  }
  return { ok: false, reason: "fora dos caminhos da plataforma" }
}

export function parseDraft(md, { lockModules }) {
  const match = FRONTMATTER_RE.exec(md)
  if (!match)
    return { problems: ["frontmatter YAML ausente (title/type/area/paths)"] }

  let frontmatter
  try {
    frontmatter = parseYaml(match[1])
  } catch (err) {
    return { problems: [`frontmatter ilegível: ${err.message}`] }
  }
  if (
    frontmatter === null ||
    typeof frontmatter !== "object" ||
    Array.isArray(frontmatter)
  ) {
    return { problems: ["frontmatter deve ser um objeto"] }
  }

  const problems = []
  const title =
    typeof frontmatter.title === "string" ? frontmatter.title.trim() : ""
  if (!title) problems.push("campo obrigatório ausente: title")
  else if (title.length > MAX_TITLE)
    problems.push(`title acima de ${MAX_TITLE} caracteres`)

  if (!TYPES.has(frontmatter.type)) {
    problems.push(
      `type inválido: ${frontmatter.type ?? "(nenhum)"} — use bug|improvement`
    )
  }

  const area = typeof frontmatter.area === "string" ? frontmatter.area : ""
  if (!BASE_AREAS.has(area) && !CATALOG_AREA_RE.test(area)) {
    problems.push(
      `area inválida: ${area || "(nenhuma)"} — use kernel-api|kernel-web|harness|docs|ci-infra|catalog/<entry>`
    )
  } else if (
    area.startsWith("catalog/") &&
    !lockModules.has(area.slice("catalog/".length))
  ) {
    problems.push(
      `area ${area}: entrada não instalada neste produto (.platform-modules.lock)`
    )
  }

  const paths = Array.isArray(frontmatter.paths)
    ? frontmatter.paths.filter((p) => typeof p === "string" && p.trim() !== "")
    : []
  if (paths.length === 0)
    problems.push("paths vazio — aponte os arquivos da plataforma afetados")
  for (const p of paths) {
    const verdict = classifyPath(p, lockModules)
    if (!verdict.ok)
      problems.push(
        `caminho fora do escopo da plataforma: ${p} — ${verdict.reason}`
      )
  }

  const body = match[2].trim()
  if (!body)
    problems.push("corpo vazio — seções What / Evidence / Suggested fix")

  return {
    draft: { title, type: frontmatter.type, area, paths, body },
    problems,
  }
}

export function scanSecrets(md) {
  const hits = []
  md.split(/\r?\n/).forEach((line, index) => {
    for (const { re, label } of SECRET_PATTERNS) {
      if (re.test(line)) {
        hits.push({ line: index + 1, label })
        break
      }
    }
  })
  return hits
}

export function composeIssue({ draft, origin, modules, submitted = false }) {
  const footer = [
    "---",
    submitted
      ? "- filed automatically by an agent from a generated product via `pnpm platform feedback --submit` — awaiting human triage"
      : "- reported from a generated product via `pnpm platform feedback`",
    `- template: ${origin?.source ?? "(unknown)"}${origin?.commit ? ` — installed \`${origin.commit}\`` : ""}`,
    `- area: ${draft.area}`,
    `- paths: ${draft.paths.map((p) => `\`${p}\``).join(", ")}`,
  ]
  if (modules.length > 0) {
    footer.push(
      `- modules: ${modules.map((m) => `${m.name}@${m.version}`).join(", ")}`
    )
  }
  return `${draft.body}\n\n${footer.join("\n")}\n`
}

export function githubRepoOf(source) {
  if (typeof source !== "string") return undefined
  const expanded = expandGitShorthand(source)
  const match =
    /^(?:https:\/\/|git@)github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(
      expanded
    )
  return match ? `${match[1]}/${match[2]}` : undefined
}

function buildIssueUrl(repo, title, body) {
  const url = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
  return url.length > MAX_URL ? undefined : url
}

const shellQuote = (value) => `'${value.replace(/'/g, "'\\''")}'`

function defaultExec(command, args, options) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options })
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? result.error?.message ?? "",
  }
}

const USAGE = `uso: pnpm platform feedback <rascunho.md> [--submit [--comment <n>]] [--json]
fluxo da skill platform-feedback: o agente rascunha .platform-feedback/<slug>.md com
frontmatter title/type/area/paths e seções What/Evidence/Suggested fix; este comando valida o
escopo (só caminhos da plataforma), procura segredos e a identidade do produto, carimba as
versões instaladas e imprime o comando gh + a URL pré-preenchida. Com --submit, abre a issue
no upstream (ou comenta na issue <n> com --comment) — só depois de o rascunho passar — e,
enviado com sucesso, apaga o rascunho e o .issue.md e imprime a URL; em falha, mantém os dois.
`

export async function feedbackCommand({
  draftPath: positionalDraft,
  options = {},
  cwd = process.cwd(),
  exec = defaultExec,
}) {
  // `parseArgs` consome o token seguinte como valor da flag: em `feedback --submit x.md`
  // o rascunho chega em `options.submit`.
  const draftPath =
    positionalDraft ??
    (typeof options.submit === "string" ? options.submit : undefined)
  const submit = options.submit !== undefined
  const commentOn = options.comment
  if (
    commentOn !== undefined &&
    (!submit || !/^\d+$/.test(String(commentOn)))
  ) {
    process.stderr.write(
      `--comment exige --submit e o número da issue upstream\n${USAGE}`
    )
    return EXIT_CODES.USAGE_ERROR
  }
  if (!draftPath) {
    process.stderr.write(USAGE)
    return EXIT_CODES.USAGE_ERROR
  }

  const answersPath = path.join(cwd, ".copier-answers.yml")
  if (!existsSync(answersPath) && existsSync(path.join(cwd, "TEMPLATE.md"))) {
    process.stderr.write(
      "você está no repositório do template — corrija aqui direto (PR + tag); o fluxo de feedback é para produtos gerados.\n"
    )
    return EXIT_CODES.USAGE_ERROR
  }

  const absDraft = path.resolve(cwd, draftPath)
  if (!existsSync(absDraft)) {
    process.stderr.write(`rascunho não encontrado: ${draftPath}\n${USAGE}`)
    return EXIT_CODES.USAGE_ERROR
  }

  const raw = readFileSync(absDraft, "utf8")
  const lock = readLock(path.join(cwd, ".platform-modules.lock"))
  const modules = Object.entries(lock.modules ?? {}).map(([name, entry]) => ({
    name,
    version: entry.version,
  }))
  const lockModules = new Set(modules.map((m) => m.name))

  const { draft, problems } = parseDraft(raw, { lockModules })
  const secrets = scanSecrets(raw)
  const identity = scanIdentity(raw, readProductIdentity(answersPath))
  if (problems.length > 0 || secrets.length > 0 || identity.length > 0) {
    for (const problem of problems)
      process.stderr.write(`bloqueado: ${problem}\n`)
    for (const hit of secrets) {
      process.stderr.write(
        `bloqueado: possível segredo na linha ${hit.line} (${hit.label}) — redija e rode de novo\n`
      )
    }
    for (const hit of identity) {
      process.stderr.write(
        `bloqueado: identidade do produto na linha ${hit.line} («${hit.value}», de .copier-answers.yml) — o upstream é público; redija e rode de novo\n`
      )
    }
    return EXIT_CODES.FEEDBACK_BLOCKED
  }

  const origin = readTemplateOrigin(answersPath)
  const body = composeIssue({ draft, origin, modules, submitted: submit })
  const outFile = absDraft.replace(/\.md$/, "") + ".issue.md"
  writeFileSync(outFile, body, "utf8")
  const relOut = path.relative(cwd, outFile)

  const repo = origin ? githubRepoOf(origin.source) : undefined
  const ghArgs = repo
    ? commentOn !== undefined
      ? ["issue", "comment", String(commentOn), "--repo", repo]
      : ["issue", "create", "--repo", repo, "--title", draft.title]
    : undefined
  const ghCommand = !repo
    ? undefined
    : commentOn !== undefined
      ? `gh issue comment ${commentOn} --repo ${repo} --body-file ${shellQuote(relOut)}`
      : `gh issue create --repo ${repo} --title ${shellQuote(draft.title)} --body-file ${shellQuote(relOut)}`
  const url = repo ? buildIssueUrl(repo, draft.title, body) : undefined

  if (submit) {
    if (!ghArgs) {
      process.stderr.write(
        `sem repositório GitHub upstream reconhecível (${origin?.source ?? ".copier-answers.yml sem _src_path"}) — nada enviado; corpo em ${relOut}\n`
      )
      return EXIT_CODES.FEEDBACK_SUBMIT_FAILED
    }
    const result = exec("gh", [...ghArgs, "--body-file", outFile], { cwd })
    if (result.status !== 0) {
      process.stderr.write(
        `gh falhou (status ${result.status ?? "n/a"}): ${result.stderr.trim()}\nnada enviado — rode à mão quando o gh estiver autenticado:\n  ${ghCommand}\n`
      )
      return EXIT_CODES.FEEDBACK_SUBMIT_FAILED
    }
    const issueUrl = result.stdout.trim().split(/\s+/).pop() ?? ""
    // A issue passa a ser o registro durável; um rascunho que sobrevive ao envio
    // vira pendência falsa no produto e apodrece longe da discussão (#12).
    rmSync(absDraft, { force: true })
    rmSync(outFile, { force: true })
    const relDraft = path.relative(cwd, absDraft)
    if (options.json) {
      process.stdout.write(
        `${JSON.stringify({ ok: true, submitted: true, repo, url: issueUrl, removed: [relDraft, relOut] }, null, 2)}\n`
      )
    } else {
      process.stderr.write(
        `${commentOn !== undefined ? `comentado na issue #${commentOn}` : "issue aberta"} no upstream; rascunho removido (${relDraft}, ${relOut})\n`
      )
      process.stdout.write(`${issueUrl}\n`)
    }
    return EXIT_CODES.OK
  }

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          title: draft.title,
          area: draft.area,
          paths: draft.paths,
          template: origin ?? null,
          modules,
          repo: repo ?? null,
          ghCommand: ghCommand ?? null,
          url: url ?? null,
          outFile: relOut,
        },
        null,
        2
      )}\n`
    )
    return EXIT_CODES.OK
  }

  const lines = [
    `rascunho validado: ${draft.paths.length} caminho(s) da plataforma, nenhum segredo detectado`,
    `corpo da issue: ${relOut}`,
    "",
  ]
  if (!origin) {
    lines.push(
      "origem do template desconhecida (.copier-answers.yml ausente ou sem _src_path) — abra a issue no upstream com o corpo acima"
    )
  } else if (!repo) {
    lines.push(
      `origem sem repositório GitHub reconhecível (${origin.source}) — abra a issue no upstream correspondente com o corpo acima`
    )
  } else {
    lines.push(
      "para abrir no upstream, rode de novo com --submit, ou à mão:",
      `  ${ghCommand}`
    )
    lines.push(
      ...(url
        ? ["ou no navegador (título e corpo já preenchidos):", `  ${url}`]
        : [
            "(corpo longo demais para URL pré-preenchida — use o comando gh acima)",
          ])
    )
  }
  process.stdout.write(`${lines.join("\n")}\n`)
  return EXIT_CODES.OK
}
