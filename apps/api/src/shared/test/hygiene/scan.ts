import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"

export type Violation = {
  rule: string
  file: string
  line: number
  snippet: string
}

export type Baseline = Record<string, Record<string, number>>

const CATALOG_ROOT = "catalog/"
const CHILD_MODULES_ROOT = "apps/api/src/modules/"
const ENTRY_KEY_PREFIX = "module:"
const ENTRY_SOURCE_DIRS = new Set(["api", "parity"])
const PARITY_DIR = "__parity__"

const IGNORED_SEGMENT =
  /(?:^|\/)(?:node_modules|dist|coverage|\.catalog-stage|__snapshots__)(?:\/|$)/

// O próprio guard nomeia cada token banido — varrê-lo seria contar a definição
// do ban como violação dele. Mesma isenção que `module-boundaries.spec.ts` dá
// aos seus fixtures; a cobertura do guard é `scan.spec.ts`, contra fixtures.
const GUARD_DIR = /(?:^|\/)src\/shared\/test\/hygiene\//

const SPEC_FILE = /\.(?:spec|int-spec|e2e-spec|test)\.tsx?$/
const HARNESS_FILE = /(?:^|\/)src\/shared\/test\//
const HARNESS_APP_FILE = /(?:^|\/)src\/shared\/test\/e2e\/app\.ts$/
const BARREL_FILE = /(?:^|\/)testing\//
const RUNNER_SETUP_FILE = /(?:^|\/)test\/setup\//

// A vizinhança onde o vocabulário de teste pode morar: o harness do kernel e o
// barrel da entrada. Fora dela, cada um destes bans é uma cópia local.
function isVocabularyHome(file: string): boolean {
  return HARNESS_FILE.test(file) || BARREL_FILE.test(file)
}

const BANNED_HELPERS = [
  "allowAll",
  "login",
  "loginAndGetCookie",
  "extractCookieValue",
  "parseSetCookie",
  "linkFromHtml",
  "waitFor",
  "pollUntil",
  "findSent",
  "makeInMemoryStorage",
  "seedUser",
] as const

const HELPER_DEFINITION = new RegExp(
  `(?:^|[^.\\w])(?:export\\s+)?(?:(?:async\\s+)?function|const|let|var)\\s+(?:${BANNED_HELPERS.join("|")})\\b`
)

// O allow-list de `apps/api/test/setup/` é plumbing do runner (design § 8):
// tudo que um spec importa mora no harness, não aqui.
const RUNNER_SETUP_ALLOWLIST = new Set([
  "global-setup.ts",
  "e2e-env.ts",
  "int-env.ts",
  "unit-env.ts",
  "e2e-after-env.ts",
  "container-uris.ts",
  "docker-runtime.ts",
])

// HRN-03: o efeito assíncrono se prova com `waitFor`/`drainOutbox`. Um laço
// escrito à mão — `while (!(await pronto()))` ou a condição de um `for`
// clássico que reconsulta — é a mesma espera, sem prazo nem erro nomeado.
// `for (const x of await consulta())` não é espera: só itera o que veio.
const POLL_LOOP = /\bwhile\s*\([^)]*\bawait\b|\bfor\s*\([^;]*;[^;]*\bawait\b/

type LineContext = { file: string; insideTest: boolean }

type HygieneRule = {
  id: string
  description: string
  appliesTo: (file: string) => boolean
  matchesLine?: (line: string, context: LineContext) => boolean
  matchesFile?: (file: string) => boolean
}

export const HYGIENE_RULES: readonly HygieneRule[] = [
  {
    id: "single-testing-module",
    description: "um único bootstrap do Nest fora de shared/test/e2e/app.ts",
    appliesTo: (file) => !HARNESS_APP_FILE.test(file),
    matchesLine: (line) => line.includes("Test.createTestingModule"),
  },
  {
    id: "no-local-helper",
    description: "helper do harness redefinido localmente",
    appliesTo: (file) => !isVocabularyHome(file),
    matchesLine: (line) => HELPER_DEFINITION.test(line),
  },
  {
    id: "no-harness-literal",
    description: "byte do PNG, origem web ou senha literal fora do harness",
    appliesTo: (file) => !isVocabularyHome(file),
    matchesLine: (line) =>
      line.includes("iVBORw0KGgo") ||
      /https?:\/\/localhost:5173/.test(line) ||
      /password\s*:\s*["'`]/i.test(line) ||
      /(?:const|let|var)\s+[A-Z_]*PASSWORD[A-Z_]*\s*=\s*["'`]/.test(line),
  },
  {
    id: "pool-owned-by-harness",
    description: "pool aberto dentro de um caso de teste",
    appliesTo: () => true,
    matchesLine: (line, context) =>
      context.insideTest && /\bcreateTestPool\s*\(/.test(line),
  },
  {
    id: "typed-deps",
    description: "dependência não tipada num spec",
    appliesTo: (file) => SPEC_FILE.test(file),
    matchesLine: (line) => /Record<\s*string\s*,\s*any\s*>/.test(line),
  },
  {
    id: "no-unsafe-cast",
    description: "as never / as unknown as fora de shared/test/**",
    appliesTo: (file) =>
      (SPEC_FILE.test(file) || BARREL_FILE.test(file)) &&
      !HARNESS_FILE.test(file),
    matchesLine: (line) => /\bas\s+never\b|\bas\s+unknown\s+as\b/.test(line),
  },
  {
    id: "no-from-props",
    description: "fromProps( num spec — use o make<Entity>() da entrada",
    appliesTo: (file) => SPEC_FILE.test(file) && !BARREL_FILE.test(file),
    matchesLine: (line) => /\.fromProps\s*\(/.test(line),
  },
  {
    id: "no-container-in-int-spec",
    description: "GenericContainer num int-spec",
    appliesTo: (file) => file.endsWith(".int-spec.ts"),
    matchesLine: (line) => line.includes("GenericContainer"),
  },
  {
    id: "no-sleep-as-proof",
    description:
      "setTimeout ou laço à mão como prova de efeito assíncrono — use waitFor/drainOutbox",
    appliesTo: (file) => SPEC_FILE.test(file) && !isVocabularyHome(file),
    matchesLine: (line) =>
      /\bsetTimeout\s*\(/.test(line) || POLL_LOOP.test(line),
  },
  {
    id: "runner-setup-allowlist",
    description: "arquivo em test/setup/ fora do plumbing do runner",
    appliesTo: (file) => RUNNER_SETUP_FILE.test(file),
    matchesFile: (file) =>
      !RUNNER_SETUP_ALLOWLIST.has(file.split("/").at(-1) ?? file),
  },
]

function closingIndex(source: string, openIndex: number): number {
  let depth = 0
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index]
    if (char === "(" || char === "{" || char === "[") depth += 1
    if (char === ")" || char === "}" || char === "]") {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

function lineOf(source: string, index: number): number {
  let line = 1
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (source[cursor] === "\n") line += 1
  }
  return line
}

/**
 * Linhas cobertas por um corpo de `it`/`test`. O casamento de delimitadores
 * ignora strings — um parêntese solto dentro de uma string alargaria a faixa,
 * o que só torna o ban mais estrito, nunca mais frouxo.
 */
function testLines(source: string): Set<number> {
  const lines = new Set<number>()
  const opener = /\b(?:it|test)(?:\.\w+)*\s*\(/g
  let match: RegExpExecArray | null

  while ((match = opener.exec(source)) !== null) {
    const open = match.index + match[0].length - 1
    const close = closingIndex(source, open)
    if (close === -1) continue
    for (let line = lineOf(source, open); line <= lineOf(source, close); ) {
      lines.add(line)
      line += 1
    }
  }
  return lines
}

export function scanSource(file: string, source: string): Violation[] {
  const violations: Violation[] = []
  const applicable = HYGIENE_RULES.filter((rule) => rule.appliesTo(file))

  for (const rule of applicable) {
    if (rule.matchesFile?.(file)) {
      violations.push({ rule: rule.id, file, line: 1, snippet: file })
    }
  }

  const lineRules = applicable.filter((rule) => rule.matchesLine)
  if (lineRules.length === 0) return violations

  const inTest = testLines(source)
  const lines = source.split("\n")
  for (const [index, text] of lines.entries()) {
    const context = { file, insideTest: inTest.has(index + 1) }
    for (const rule of lineRules) {
      if (rule.matchesLine?.(text, context)) {
        violations.push({
          rule: rule.id,
          file,
          line: index + 1,
          snippet: text.trim().slice(0, 120),
        })
      }
    }
  }

  return violations
}

export function collectScanFiles(root: string, roots: string[]): string[] {
  const files: string[] = []
  for (const relRoot of roots) {
    const abs = resolve(root, relRoot)
    if (!existsSync(abs) || !statSync(abs).isDirectory()) continue
    for (const entry of readdirSync(abs, {
      recursive: true,
      encoding: "utf8",
    })) {
      const rel = `${relRoot}/${entry.split("\\").join("/")}`
      if (IGNORED_SEGMENT.test(rel) || GUARD_DIR.test(rel)) continue
      if (!/\.tsx?$/.test(rel)) continue
      if (!statSync(resolve(root, rel)).isFile()) continue
      files.push(rel)
    }
  }
  return files.sort()
}

export function scanFiles(root: string, files: string[]): Violation[] {
  return files.flatMap((file) =>
    scanSource(file, readFileSync(resolve(root, file), "utf8"))
  )
}

export function formatViolation(violation: Violation): string {
  return `${violation.rule} · ${violation.file}:${violation.line} · ${violation.snippet}`
}

/**
 * A identidade de um arquivo, igual nos dois layouts. O template guarda uma
 * entrada em `catalog/<entrada>/[<variante>/]{api|parity}/<resto>` e a
 * instalação copia isso para `apps/api/src/modules/<entrada>/<resto>` — o
 * parity sob `__parity__/` (`scripts/platform/lib/plan.mjs:100,123`). O
 * baseline é escrito nesta forma neutra para que um registro feito no template
 * case com o mesmo arquivo já instalado num filho. Arquivo do kernel — e o que
 * só existe no template, como `catalog/<entrada>/web/**` — fica com o próprio
 * caminho.
 */
export function canonicalKey(file: string): string {
  if (file.startsWith(CHILD_MODULES_ROOT)) {
    const [entry, ...rest] = file.slice(CHILD_MODULES_ROOT.length).split("/")
    if (entry === undefined || entry === "" || rest.length === 0) return file
    return `${ENTRY_KEY_PREFIX}${entry}/${rest.join("/")}`
  }
  if (!file.startsWith(CATALOG_ROOT)) return file

  const parts = file.slice(CATALOG_ROOT.length).split("/")
  const entry = parts[0]
  // `catalog/attachment/api/api/**` existe: o `api/` da entrada vem antes do
  // `api/` interno, então a variante só é considerada quando o segmento 1 não é
  // ele próprio um diretório de origem.
  const sourceIndex = ENTRY_SOURCE_DIRS.has(parts[1] ?? "") ? 1 : 2
  const source = parts[sourceIndex]
  const rest = parts.slice(sourceIndex + 1)
  if (entry === undefined || entry === "") return file
  if (source === undefined || !ENTRY_SOURCE_DIRS.has(source)) return file
  if (rest.length === 0) return file

  const tail = source === "parity" ? [PARITY_DIR, ...rest] : rest
  return `${ENTRY_KEY_PREFIX}${entry}/${tail.join("/")}`
}

function entryOfKey(key: string): string | null {
  if (!key.startsWith(ENTRY_KEY_PREFIX)) return null
  const name = key.slice(ENTRY_KEY_PREFIX.length).split("/")[0]
  return name === undefined || name === "" ? null : name
}

/** As entradas presentes na árvore varrida, em qualquer um dos dois layouts. */
export function entriesOf(files: readonly string[]): Set<string> {
  const entries = new Set<string>()
  for (const file of files) {
    const entry = entryOfKey(canonicalKey(file))
    if (entry !== null) entries.add(entry)
  }
  return entries
}

// SPEC_DEVIATION: design § 6 says "a baseline entry that no longer matches also
// fails", unconditionally. A record out of this tree's reach is inert instead.
// Reason: the baseline ships from the template, where every entry and /catalog
// exist, so the rule is unchanged there; a child installs only some entries and
// never gets /catalog (AD-013), so the unconditional reading made the guard red
// on day one in every child — a baseline of files it cannot have.
/**
 * Um registro só é cobrado onde o arquivo que ele nomeia pode existir: a
 * entrada instalada nesta árvore, ou o `catalog/` — âncora do copier (AD-013),
 * que nunca chega num filho. Isto separa *não instalado* de *defasado*; não
 * afrouxa nada, porque um registro fora de alcance não tem como esconder
 * violação alguma: apagar a entrada apaga junto os arquivos que a violariam.
 */
function isObservable(
  key: string,
  installed: ReadonlySet<string>,
  hasCatalog: boolean
): boolean {
  const entry = entryOfKey(key)
  if (entry !== null) return installed.has(entry)
  if (key.startsWith(CATALOG_ROOT)) return hasCatalog
  return true
}

function countByKey(violations: Violation[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const violation of violations) {
    const key = canonicalKey(violation.file)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/**
 * GA-9: o baseline só encolhe. Uma violação acima do registrado reprova; um
 * registro que já não corresponde reprova também — senão o arquivo vira
 * allow-list e o ban perde a força. `scanned` é a lista de arquivos varridos:
 * é dela que sai o alcance de cada registro (ver `isObservable`).
 */
export function compareToBaseline(
  rule: string,
  violations: Violation[],
  baseline: Baseline,
  scanned: readonly string[]
): { unrecorded: string[]; stale: string[] } {
  const matching = violations.filter((v) => v.rule === rule)
  const counts = countByKey(matching)
  const installed = entriesOf(scanned)
  const hasCatalog = scanned.some((file) => file.startsWith(CATALOG_ROOT))
  const unrecorded: string[] = []
  const stale: string[] = []

  for (const violation of matching) {
    const key = canonicalKey(violation.file)
    const recorded = baseline[key]?.[rule] ?? 0
    const found = counts.get(key) ?? 0
    if (found > recorded) unrecorded.push(formatViolation(violation))
  }

  for (const [key, rules] of Object.entries(baseline)) {
    const recorded = rules[rule]
    if (recorded === undefined) continue
    if (!isObservable(key, installed, hasCatalog)) continue
    const found = counts.get(key) ?? 0
    if (found < recorded) {
      stale.push(
        `${rule} · ${key} · baseline registra ${String(recorded)}, a árvore tem ${String(found)} — rode o gerador do baseline`
      )
    }
  }

  return { unrecorded, stale }
}

/**
 * Soma duas leituras do baseline: o do template e o overlay do produto. A
 * contagem de cada (arquivo, regra) é a soma das duas — o produto só registra
 * o que o template não cobre.
 */
export function mergeBaselines(...parts: readonly Baseline[]): Baseline {
  const merged: Baseline = {}
  for (const part of parts) {
    for (const [key, rules] of Object.entries(part)) {
      const target = merged[key] ?? {}
      for (const [rule, count] of Object.entries(rules)) {
        target[rule] = (target[rule] ?? 0) + count
      }
      merged[key] = target
    }
  }
  return merged
}

/**
 * O que `current` registra além de `base`: o overlay do produto, calculado a
 * partir do baseline do template, que o `write` nunca reescreve.
 */
export function baselineOverlay(current: Baseline, base: Baseline): Baseline {
  const overlay: Baseline = {}
  for (const [key, rules] of Object.entries(current)) {
    for (const [rule, count] of Object.entries(rules)) {
      const extra = count - (base[key]?.[rule] ?? 0)
      if (extra <= 0) continue
      overlay[key] = { ...overlay[key], [rule]: extra }
    }
  }
  return overlay
}
