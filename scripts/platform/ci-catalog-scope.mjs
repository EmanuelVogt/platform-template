// Quais entradas de catálogo o `template-ci.yml` precisa verificar para um diff. Só o que
// o diff alcança: a entrada tocada e quem depende dela, tudo quando o kernel ou a
// ferramenta mudou, nada quando o diff é só prosa ou harness. Na dúvida (base que não
// resolve, caminho desconhecido) a resposta é sempre "todas" — e o release roda a matriz
// inteira de qualquer forma (template-release.yml). Só importa módulos do Node: o job
// `scope` roda sem `pnpm install`.
// Uso: node scripts/platform/ci-catalog-scope.mjs <base> → `["identity","tag"]` em JSON.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { discoverEntries } from "./lib/entries.mjs"
import { isMain } from "./lib/is-main.mjs"

// Não mudam o que `catalog:check` instala, compila ou testa; `gates` e `smoke` os cobrem.
const INERT = [
  /\.md(\.jinja)?$/,
  /^docs\//,
  /^\.(agents|claude|ca-plans|specs)\//,
]
const ENTRY_PATH = /^catalog\/([^/]+)\//

function withDependents(names, entries) {
  const reached = new Set(names)
  let size
  do {
    size = reached.size
    for (const { name, dependsOn } of entries) {
      if (dependsOn.some((dep) => reached.has(dep))) reached.add(name)
    }
  } while (reached.size > size)
  return reached
}

/** `files` ausente = base não resolvida: todas as entradas. */
export function catalogScope({ files, entries }) {
  const all = entries.map(({ name }) => name).sort()
  if (!files) return all
  const touched = new Set()
  for (const file of files) {
    if (INERT.some((pattern) => pattern.test(file))) continue
    const name = ENTRY_PATH.exec(file)?.[1]
    if (!all.includes(name)) return all
    touched.add(name)
  }
  return [...withDependents(touched, entries)].sort()
}

export function readEntries(catalogRoot) {
  return discoverEntries(catalogRoot).map((dir) => {
    const manifest = JSON.parse(
      readFileSync(path.join(dir, "module.json"), "utf8")
    )
    return {
      name: manifest.name,
      dependsOn: (manifest.dependsOn ?? []).map((dep) => dep.name),
    }
  })
}

// Dois pontos, não três: num force push `base` não é ancestral e o merge-base esconderia
// o que o push removeu. `--no-renames` lista também o caminho de origem de um arquivo movido.
export function changedFiles(base, { cwd = process.cwd() } = {}) {
  if (!base) return undefined
  try {
    return execFileSync(
      "git",
      ["diff", "--name-only", "--no-renames", base, "HEAD"],
      {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }
    )
      .split("\n")
      .filter(Boolean)
  } catch {
    return undefined
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  const scope = catalogScope({
    files: changedFiles(process.argv[2]),
    entries: readEntries(path.join(process.cwd(), "catalog")),
  })
  process.stdout.write(`${JSON.stringify(scope)}\n`)
}
