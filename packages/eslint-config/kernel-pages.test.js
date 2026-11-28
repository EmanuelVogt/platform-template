import assert from "node:assert/strict"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"

import { ESLint } from "eslint"
import tseslint from "typescript-eslint"

import { reactConfig } from "./react.js"

// Guard de AC-07: um produto que já tem kit em `src/shared/ui` não pode ver
// `platform/no-raw-ui` disparar em arquivo que o kernel entrega (o produto não
// edita arquivos da plataforma). Lê as pastas de stack do template, que o filho
// não tem (`apps/web`): lá o teste se pula, pelo `skip` abaixo.
const REPO_ROOT = path.resolve(import.meta.dirname, "../..")
const STACKS = ["apps/web-vite/src", "apps/web-next/src"].map((dir) =>
  path.join(REPO_ROOT, dir)
)
// Mesmo recorte da regra em `react.js`: só test/spec ficam de fora; stories
// entram, porque o lint do produto também as checa.
const RULE_EXEMPT_FILE = /\.(test|spec)\.tsx$/

function kernelTsxFiles(srcDir) {
  return readdirSync(srcDir, { recursive: true })
    .filter((file) => file.endsWith(".tsx") && !RULE_EXEMPT_FILE.test(file))
    .map((file) => path.join(srcDir, file))
}

describe("kernel-shipped pages with a product kit present", () => {
  it(
    "raise no platform/no-raw-ui",
    { skip: !STACKS.every((dir) => existsSync(dir)) },
    async () => {
      const cwd = mkdtempSync(path.join(tmpdir(), "kernel-pages-"))
      try {
        mkdirSync(path.join(cwd, "src/shared/ui"), { recursive: true })
        writeFileSync(
          path.join(cwd, "src/shared/ui/button.tsx"),
          "export const Button = () => null\n"
        )
        const eslint = new ESLint({
          cwd,
          overrideConfigFile: true,
          overrideConfig: [
            ...reactConfig,
            // sem tsconfig no tmp: a regra não usa type info
            tseslint.configs.disableTypeChecked,
            { languageOptions: { parserOptions: { projectService: false } } },
          ],
        })
        const offenders = []
        for (const srcDir of STACKS) {
          for (const file of kernelTsxFiles(srcDir)) {
            // mesmo sufixo `src/...` sob o cwd com kit, para a regra enxergar o kit
            const virtual = path.join(cwd, "src", path.relative(srcDir, file))
            const [real] = await eslint.lintText(readFileSync(file, "utf8"), {
              filePath: virtual,
            })
            for (const m of real.messages) {
              if (m.ruleId === "platform/no-raw-ui") {
                offenders.push(`${path.relative(REPO_ROOT, file)}:${m.line}`)
              }
            }
          }
        }
        assert.deepEqual(offenders, [])
      } finally {
        rmSync(cwd, { recursive: true, force: true })
      }
    }
  )
})
