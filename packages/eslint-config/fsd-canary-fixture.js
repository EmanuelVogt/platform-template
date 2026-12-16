import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { ESLint } from "eslint"
import tseslint from "typescript-eslint"

// Canário das configs FSD: monta um projeto mínimo em disco, roda o ESLint de
// verdade e devolve as mensagens. Só assim se prova que o resolver materializa o
// alias e que a regra não silencia — afirmar a forma do objeto de config não prova.
//
// eslint-plugin-boundaries resolve `include`/padrões a partir de `process.cwd()`,
// não do `cwd` do ESLint; por isso o chdir.
export async function lintFixture(config, files, targets) {
  const root = mkdtempSync(path.join(tmpdir(), "fsd-canary-"))
  const write = (rel, content) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), content)
  }
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        baseUrl: ".",
        paths: { "@/*": ["./src/*"] },
        module: "esnext",
        moduleResolution: "bundler",
      },
    })
  )
  for (const [rel, content] of Object.entries(files)) write(rel, content)
  const previous = process.cwd()
  process.chdir(root)
  try {
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: [
        {
          files: ["**/*.{ts,tsx}"],
          languageOptions: { parser: tseslint.parser },
        },
        ...config,
      ],
    })
    const out = {}
    for (const target of targets) {
      const [result] = await eslint.lintFiles([path.join(root, target)])
      out[target] = result.messages
        .filter((message) => message.ruleId?.startsWith("boundaries/"))
        .map((message) => message.ruleId)
    }
    return out
  } finally {
    process.chdir(previous)
  }
}
