#!/usr/bin/env node
// Handbook protocol, three modes (argv[2]). Two scopes, one mechanism:
//   backend  — apps/api/src and the catalog api trees -> skill backend-architecture
//   frontend — apps/web-vite/src and apps/web-next/src -> skill frontend-architecture
// mark  (PostToolUse Read|Skill): records that THIS agent loaded a scope's handbook (whole
//       Read of its SKILL.md, or the Skill tool).
// gate  (PreToolUse Edit|Write|MultiEdit): blocks the backend generated files always;
//       blocks a production .ts/.tsx edit until the scope's handbook is marked; then, for
//       the backend only, blocks the regex-detectable subset of the layer table / Golden
//       Rules, only for hits NEW versus the file's current content.
// reset (SessionStart compact|clear): drops the main thread's markers (its context is gone).
// State is keyed on session_id; without one the hook does nothing.
// Escape hatch: PLATFORM_BACKEND_PROTOCOL_OFF=1. Any internal error exits 0.
// Harness tooling — not app code.
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, posix } from "node:path"

const GENERATED = [
  "apps/api/src/platform-modules.ts",
  "apps/api/src/db/platform-schema.ts",
]
const BACKEND = "backend-architecture"
const FRONTEND = "frontend-architecture"
const SKILLS = [BACKEND, FRONTEND]
const handbookPath = (skill) =>
  new RegExp(`/[.](?:agents|claude)/skills/${skill}/SKILL[.]md$`)
const WEB_RE = /(?:^|\/)apps\/web-(?:vite|next)\/src\//
const CATALOG_RE = /(?:^|\/)catalog\/([^/]+)\/(?:api\/|[^/]+\/api\/)(.*)$/
const TX_MARKER =
  /@Transactional\(|@ReadOnly\(|@NonTransactional\(\s*"[^"]+"\s*\)|txManager[.]run\(|txm[.]run\(/
const LAYERS = ["api", "application", "domain", "infrastructure"]

const mode = process.argv[2]

function main() {
  if (process.env.PLATFORM_BACKEND_PROTOCOL_OFF === "1") process.exit(0)
  const input = JSON.parse(readFileSync(0, "utf8"))
  if (typeof input.session_id !== "string" || !input.session_id) return
  if (mode === "mark") return mark(input)
  if (mode === "gate") return gate(input)
  if (mode === "reset") return reset(input)
}

function markerPath(input, agent, skill) {
  const safe = (value) => String(value).replace(/[^A-Za-z0-9_-]/g, "_")
  return join(
    tmpdir(),
    `platform-backend-protocol-${safe(input.session_id)}-${safe(agent)}-${skill}`
  )
}

function agentKey(input) {
  return input.agent_id ?? "main"
}

function reset(input) {
  for (const skill of SKILLS)
    rmSync(markerPath(input, "main", skill), { force: true })
}

function mark(input) {
  const ti = input.tool_input ?? {}
  for (const skill of SKILLS) {
    let loaded = false
    if (typeof ti.skill === "string") {
      loaded = ti.skill.split(":").pop() === skill
    } else if (typeof ti.file_path === "string") {
      const file = ti.file_path.replace(/\\/g, "/")
      if (handbookPath(skill).test(`/${file}`)) loaded = readsWhole(ti)
    }
    if (loaded) writeFileSync(markerPath(input, agentKey(input), skill), "1")
  }
}

function readsWhole(ti) {
  if (ti.offset !== undefined && Number(ti.offset) > 1) return false
  if (ti.limit === undefined) return true
  try {
    const lines = readFileSync(ti.file_path, "utf8").split("\n").length
    return Number(ti.limit) >= lines
  } catch {
    return false
  }
}

function scopeOf(rawPath) {
  const path = rawPath.replace(/\\/g, "/")
  if (/[.]md$|[.]d[.]ts$|\/generated\/|\/node_modules\//.test(path)) return null
  const apiAt = `/${path}`.indexOf("/apps/api/src/")
  const catalog = CATALOG_RE.exec(`/${path}`)
  if (apiAt === -1 && !catalog) return null
  if (apiAt !== -1 && (!catalog || apiAt < `/${path}`.indexOf("/catalog/"))) {
    const rel = `/${path}`.slice(apiAt + 1)
    return apiScope(rel)
  }
  const catalogAt = `/${path}`.indexOf(`/catalog/${catalog[1]}/`)
  const rel = `/${path}`.slice(catalogAt + 1)
  const restAt = rel.length - catalog[2].length
  const root = rel.slice(0, restAt - 1)
  return {
    rel,
    area: "module",
    catalog: true,
    root,
    layer: layerOf(catalog[2]),
    inner: catalog[2],
    moduleName: catalog[1],
  }
}

function apiScope(rel) {
  const module = /^apps\/api\/src\/modules\/([^/]+)\/(.*)$/.exec(rel)
  if (module) {
    return {
      rel,
      area: "module",
      catalog: false,
      root: `apps/api/src/modules/${module[1]}`,
      layer: layerOf(module[2]),
      inner: module[2],
      moduleName: module[1],
    }
  }
  const shared = /^apps\/api\/src\/shared\//.test(rel)
  return {
    rel,
    area: shared ? "shared" : "other",
    catalog: false,
    root: null,
    layer: "root",
    inner: rel,
    moduleName: null,
  }
}

function layerOf(inner) {
  const first = inner.split("/")[0]
  return LAYERS.includes(first) ? first : "root"
}

function gate(input) {
  const ti = input.tool_input ?? {}
  if (typeof ti.file_path !== "string") return
  if (isProductionWeb(ti.file_path)) {
    if (!existsMarker(markerPath(input, agentKey(input), FRONTEND))) {
      block(
        `Edit of ${ti.file_path} blocked: this agent has not loaded the frontend handbook yet.
Call the Skill tool with skill "frontend-architecture", or Read .agents/skills/frontend-architecture/SKILL.md whole, then repeat the edit.
It holds the FSD layers, the TanStack Query data layer, routing and access control, forms and the Next shell delta.`
      )
    }
    return
  }
  const scope = scopeOf(ti.file_path)
  if (!scope) return

  const norm = scope.rel
  if (GENERATED.includes(norm)) {
    block(
      `${norm} is generated by \`pnpm platform module\`; never edit it by hand. Install or remove the module with the platform CLI and let it regenerate the file.`
    )
  }

  if (!isProductionTs(norm)) return

  const present = existsMarker(markerPath(input, agentKey(input), BACKEND))
  if (!present) {
    block(
      `Edit of ${norm} blocked: this agent has not loaded the backend handbook yet.
Call the Skill tool with skill "backend-architecture" or Read .agents/skills/backend-architecture/SKILL.md whole, then repeat the edit.
It holds the layer table (api/application/domain/infrastructure), the Golden Rules, the HTTP edge, transactions and outbox. The api conformance specs re-run when you stop.`
    )
  }

  const before = readCurrent(ti.file_path)
  const after = computeAfter(ti, before)
  if (after === null) return
  const counts = new Map()
  for (const hit of detect(scope, before ?? "")) {
    counts.set(hit.key, (counts.get(hit.key) ?? 0) + 1)
  }
  const fresh = []
  for (const hit of detect(scope, after)) {
    const left = counts.get(hit.key) ?? 0
    if (left > 0) counts.set(hit.key, left - 1)
    else fresh.push(hit)
  }
  if (fresh.length === 0) return
  const lines = fresh.map(
    (hit) =>
      `${norm}:${hit.line} — ${hit.rule.id} (${hit.rule.ref}): ${hit.rule.fix}`
  )
  block(
    `Write to ${norm} blocked by the backend handbook rules:\n${lines.join("\n")}\nFix the lines above and repeat (.agents/skills/backend-architecture/SKILL.md). Escape hatch for debugging the harness: PLATFORM_BACKEND_PROTOCOL_OFF=1.`
  )
}

function isProductionWeb(rawPath) {
  const path = `/${rawPath.replace(/\\/g, "/")}`
  if (!WEB_RE.test(path) || /\/node_modules\//.test(path)) return false
  if (!/[.](?:ts|tsx)$/.test(path) || /[.]d[.]ts$/.test(path)) return false
  return !/[.](?:spec|test|stories)[.]tsx?$|\/__tests__\/|\/generated\//.test(
    path
  )
}

function isProductionTs(norm) {
  if (!/[.](?:ts|tsx|mts)$/.test(norm)) return false
  return !/[.]spec[.]ts$|-spec[.]ts$|[.]test[.]ts$|\/testing\/|\/test\//.test(
    norm
  )
}

function existsMarker(path) {
  try {
    readFileSync(path)
    return true
  } catch {
    return false
  }
}

function block(message) {
  process.stderr.write(`${message}\n`)
  process.exit(2)
}

function readCurrent(file) {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return null
  }
}

function replaceIn(text, oldString, newString, all) {
  const first = text.indexOf(oldString)
  if (first === -1 || oldString === "") return null
  if (!all) {
    return (
      text.slice(0, first) + newString + text.slice(first + oldString.length)
    )
  }
  return text.split(oldString).join(newString)
}

function computeAfter(ti, before) {
  if (typeof ti.content === "string") return ti.content
  if (Array.isArray(ti.edits)) {
    const news = ti.edits.map((edit) => String(edit?.new_string ?? ""))
    if (before === null) return news.join("\n")
    let text = before
    for (const edit of ti.edits) {
      const next = replaceIn(
        text,
        String(edit?.old_string ?? ""),
        String(edit?.new_string ?? ""),
        edit?.replace_all === true
      )
      if (next === null) return news.join("\n")
      text = next
    }
    return text
  }
  if (typeof ti.new_string !== "string") return null
  if (before === null) return ti.new_string
  const next = replaceIn(
    before,
    String(ti.old_string ?? ""),
    ti.new_string,
    ti.replace_all === true
  )
  return next ?? ti.new_string
}

const RULES = {
  domain: {
    id: "domain-framework-import",
    ref: "Golden Rule 4",
    fix: "domain/ is pure TypeScript; no framework, ORM, zod, logging, request-context or other layer imports",
  },
  layer: {
    id: "layer-crossing",
    ref: "layer table",
    fix: "respect the layer table: application depends on domain, infrastructure implements it, api only calls application and DTOs",
  },
  cross: {
    id: "cross-module-deep-import",
    ref: "Golden Rule 5, 30",
    fix: "another module is reached only through its api/facades or api/events",
  },
  shared: {
    id: "shared-imports-modules",
    ref: "RULE A",
    fix: "shared/ never imports from modules/",
  },
  root: {
    id: "root-connection",
    ref: "TransactionManager only",
    fix: "do not inject the root connection; go through TransactionManager",
  },
  console: {
    id: "console",
    ref: "Golden Rule 19",
    fix: "use the injected pino logger, not console",
  },
  emit: {
    id: "direct-emit",
    ref: "Golden Rule 13",
    fix: "publish through OutboxPublisher.publish inside @Transactional; listen with OnEvent",
  },
  result: {
    id: "result-either",
    ref: "Golden Rule 25",
    fix: "throw a DomainError; no Result/Either types",
  },
  forward: {
    id: "forward-ref",
    ref: "handbook layout",
    fix: "extract a leaf module instead of forwardRef",
  },
  repoTx: {
    id: "repository-tx-param",
    ref: "Golden Rule 18",
    fix: "repositories take no tx parameter; they use the injected TransactionManager",
  },
  useCaseTx: {
    id: "use-case-tx-decorator",
    ref: "transactional-coverage",
    fix: 'add @Transactional(), @ReadOnly() or @NonTransactional("reason") next to @UseCase',
  },
}

const FRAMEWORK_SPEC =
  /^(?:@nestjs\/|drizzle-orm|zod(?:\/|$)|pino|@opentelemetry\/)|request-context|logging|logger|\/infrastructure\/|\/application\/|\/api\//

function blankComments(content) {
  const noBlocks = content.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, " ")
  )
  return noBlocks
    .split("\n")
    .map((line) => (line.trimStart().startsWith("//") ? "" : line))
    .join("\n")
}

function importStatements(text) {
  const out = []
  const re =
    /(?:^|[\n;])[ \t]*(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']|(?:^|[\n;])[ \t]*import\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']\s*\)|\bimport\(\s*["']([^"']+)["']\s*\)/g
  for (const match of text.matchAll(re)) {
    const start = match.index + match[0].search(/\S/)
    const line = text.slice(0, start).split("\n").length
    const spec = match[4] ?? match[5] ?? match[6] ?? match[7]
    const clause = match[3] ?? ""
    const typeOnly =
      Boolean(match[2]) ||
      /^\{\s*(?:type\s+[\w$]+(?:\s+as\s+[\w$]+)?\s*,?\s*)+\}$/.test(
        clause.trim()
      )
    out.push({
      spec,
      clause,
      typeOnly,
      line,
      text: match[0].trim().replace(/\s+/g, " "),
    })
  }
  return out
}

function resolveSpec(scope, spec) {
  if (spec.startsWith(".")) {
    return posix.join(posix.dirname(scope.rel), spec)
  }
  if (spec.startsWith("src/") && scope.rel.startsWith("apps/api/")) {
    return `apps/api/${spec}`
  }
  return null
}

function detect(scope, content) {
  const text = blankComments(content)
  const lines = text.split("\n")
  const hits = []
  const add = (rule, line, raw) =>
    hits.push({ rule, line, key: `${rule.id}\u0000${raw.trim()}` })
  const isModule = scope.area === "module"
  const file = scope.rel.split("/").pop()

  for (const imp of importStatements(text)) {
    const resolved = resolveSpec(scope, imp.spec)
    if (scope.layer === "domain" && isModule && FRAMEWORK_SPEC.test(imp.spec)) {
      add(RULES.domain, imp.line, imp.text)
    }
    if (
      isModule &&
      resolved &&
      scope.root &&
      resolved.startsWith(`${scope.root}/`)
    ) {
      const target = resolved.slice(scope.root.length + 1)
      const targetLayer = layerOf(target)
      const crossing =
        (scope.layer === "application" &&
          targetLayer === "infrastructure" &&
          !target.startsWith("infrastructure/events/")) ||
        (scope.layer === "infrastructure" &&
          (targetLayer === "application" || targetLayer === "api")) ||
        (scope.layer === "api" &&
          (targetLayer === "infrastructure" ||
            (target.startsWith("domain/entities/") && !imp.typeOnly)))
      if (crossing) add(RULES.layer, imp.line, imp.text)
    }
    if (resolved && !scope.catalog) {
      const other = /^apps\/api\/src\/modules\/([^/]+)\/(.*)$/.exec(resolved)
      if (other && scope.area === "module" && other[1] !== scope.moduleName) {
        const rest = other[2]
        const allowed =
          rest.startsWith("api/facades/") ||
          rest.startsWith("api/events/") ||
          /^[^/]+[.]module$/.test(rest)
        if (!allowed) add(RULES.cross, imp.line, imp.text)
      }
      if (other && scope.area === "shared")
        add(RULES.shared, imp.line, imp.text)
      if (
        !other &&
        scope.area === "shared" &&
        /^apps\/api\/src\/modules(?:\/|$)/.test(resolved)
      ) {
        add(RULES.shared, imp.line, imp.text)
      }
    }
    if (
      isModule &&
      /drizzle[.]provider/.test(imp.spec) &&
      /\b(?:DRIZZLE|PG_POOL|DrizzleDb|DrizzleTx|DrizzleSchema)\b/.test(
        imp.clause
      )
    ) {
      add(RULES.root, imp.line, imp.text)
    }
    if (
      isModule &&
      (/\bEventEmitter2\b/.test(imp.clause) ||
        ["eventemitter2", "events", "node:events"].includes(imp.spec))
    ) {
      add(RULES.emit, imp.line, imp.text)
    }
    if (
      (isModule || scope.area === "shared") &&
      ["neverthrow", "fp-ts/Either", "ts-results"].includes(imp.spec)
    ) {
      add(RULES.result, imp.line, imp.text)
    }
  }

  const repoFile =
    scope.layer === "infrastructure" &&
    /[.](?:repository|reader)[.]ts$/.test(file)
  lines.forEach((line, index) => {
    const number = index + 1
    if (
      isModule &&
      /\bconsole[.](?:log|info|warn|error|debug|trace)\(/.test(line)
    )
      add(RULES.console, number, line)
    if (
      (isModule || scope.area === "shared") &&
      /\b(?:Result|Either)</.test(line)
    )
      add(RULES.result, number, line)
    if (isModule && /\bforwardRef\(/.test(line))
      add(RULES.forward, number, line)
    if (
      isModule &&
      repoFile &&
      /[(,]\s*(?:tx|trx)\s*\??\s*:(?!\s*TransactionManager)/.test(line)
    )
      add(RULES.repoTx, number, line)
  })

  if (isModule && scope.inner.startsWith("application/use-cases/")) {
    const at = lines.findIndex((line) => line.includes("@UseCase("))
    if (at !== -1 && !TX_MARKER.test(text))
      add(RULES.useCaseTx, at + 1, lines[at])
  }
  return hits
}

try {
  main()
} catch {
  process.exit(0)
}
