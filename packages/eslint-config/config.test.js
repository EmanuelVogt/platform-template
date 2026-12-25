import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { ESLint } from "eslint"

import { baseConfig } from "./base.js"
import { fsdConfig } from "./fsd.js"
import { nestConfig } from "./nest.js"
import { reactConfig } from "./react.js"
import { vitestConfig, vitestNodeConfig } from "./vitest.js"

// A composição é a mesma dos apps (`apps/api/eslint.config.mjs`,
// `apps/web-vite/eslint.config.js`): uma regra ligada em `vitest.js` mas
// desligada por um bloco posterior resolveria `off` sem ninguém perceber.
const API_CONFIG = [...nestConfig, ...vitestNodeConfig]
const WEB_CONFIG = [...reactConfig, ...fsdConfig, ...vitestConfig]

const API_TEST_FILE = "src/modules/example/example.spec.ts"
const WEB_TEST_FILE = "src/pages/example/example.test.tsx"

async function severities(overrideConfig, filePath) {
  const eslint = new ESLint({
    cwd: import.meta.dirname,
    overrideConfigFile: true,
    overrideConfig,
  })
  const config = await eslint.calculateConfigForFile(filePath)
  return config.rules ?? {}
}

function severityOf(rules, ruleId) {
  const entry = rules[ruleId]
  return Array.isArray(entry) ? entry[0] : entry
}

const VITEST_ERROR_RULES = [
  "vitest/no-focused-tests",
  "vitest/no-disabled-tests",
  "vitest/expect-expect",
  "vitest/no-conditional-expect",
]

const TESTING_LIBRARY_RULES = [
  "testing-library/no-node-access",
  "testing-library/prefer-screen-queries",
  "testing-library/no-wait-for-multiple-assertions",
]

const JEST_DOM_RULES = [
  "jest-dom/prefer-checked",
  "jest-dom/prefer-empty",
  "jest-dom/prefer-enabled-disabled",
  "jest-dom/prefer-focus",
  "jest-dom/prefer-in-document",
  "jest-dom/prefer-required",
  "jest-dom/prefer-to-have-attribute",
  "jest-dom/prefer-to-have-class",
  "jest-dom/prefer-to-have-style",
  "jest-dom/prefer-to-have-text-content",
  "jest-dom/prefer-to-have-value",
]

describe("LNT-01 — severidades resolvidas para um arquivo de teste da api", () => {
  for (const ruleId of VITEST_ERROR_RULES) {
    it(`${ruleId} resolve error em ${API_TEST_FILE}`, async () => {
      const rules = await severities(API_CONFIG, API_TEST_FILE)
      assert.equal(severityOf(rules, ruleId), 2)
    })
  }

  it("as regras de jest-dom não alcançam a api", async () => {
    const rules = await severities(API_CONFIG, API_TEST_FILE)
    for (const ruleId of JEST_DOM_RULES) {
      assert.equal(severityOf(rules, ruleId), undefined, ruleId)
    }
  })
})

describe("LNT-01 — severidades resolvidas para um arquivo de teste do web", () => {
  for (const ruleId of VITEST_ERROR_RULES) {
    it(`${ruleId} resolve error em ${WEB_TEST_FILE}`, async () => {
      const rules = await severities(WEB_CONFIG, WEB_TEST_FILE)
      assert.equal(severityOf(rules, ruleId), 2)
    })
  }

  it("as regras recomendadas de testing-library resolvem error", async () => {
    const rules = await severities(WEB_CONFIG, WEB_TEST_FILE)
    for (const ruleId of TESTING_LIBRARY_RULES) {
      assert.equal(severityOf(rules, ruleId), 2, ruleId)
    }
  })

  it("as regras recomendadas de jest-dom resolvem error", async () => {
    const rules = await severities(WEB_CONFIG, WEB_TEST_FILE)
    for (const ruleId of JEST_DOM_RULES) {
      assert.equal(severityOf(rules, ruleId), 2, ruleId)
    }
  })
})

describe("LNT-02 — a regra local alcança os dois lados", () => {
  it(`platform/no-existence-only-assert resolve error em ${API_TEST_FILE}`, async () => {
    const rules = await severities(API_CONFIG, API_TEST_FILE)
    assert.equal(severityOf(rules, "platform/no-existence-only-assert"), 2)
  })

  it(`platform/no-existence-only-assert resolve error em ${WEB_TEST_FILE}`, async () => {
    const rules = await severities(WEB_CONFIG, WEB_TEST_FILE)
    assert.equal(severityOf(rules, "platform/no-existence-only-assert"), 2)
  })
})

describe("LNT-01 — o endurecimento não vaza para código de produção", () => {
  it("no-focused-tests não resolve em um arquivo que não é de teste", async () => {
    const rules = await severities(API_CONFIG, "src/modules/example/example.ts")
    assert.equal(severityOf(rules, "vitest/no-focused-tests"), undefined)
  })

  it("no-existence-only-assert não resolve em um arquivo que não é de teste", async () => {
    const rules = await severities(API_CONFIG, "src/modules/example/example.ts")
    assert.equal(
      severityOf(rules, "platform/no-existence-only-assert"),
      undefined
    )
  })
})

describe("platform/no-raw-ui — alcance por caminho", () => {
  const RULE = "platform/no-raw-ui"

  it("resolve error em um .tsx de página do web", async () => {
    const rules = await severities(
      WEB_CONFIG,
      "src/pages/example/example-page.tsx"
    )
    assert.equal(severityOf(rules, RULE), 2)
  })

  it("não resolve dentro de shared/ui", async () => {
    const rules = await severities(
      WEB_CONFIG,
      "src/shared/ui/button/button.tsx"
    )
    assert.equal(severityOf(rules, RULE), undefined)
  })

  it("não resolve em arquivos de teste e spec", async () => {
    const test = await severities(WEB_CONFIG, WEB_TEST_FILE)
    const spec = await severities(
      WEB_CONFIG,
      "src/pages/example/example.spec.tsx"
    )
    assert.equal(severityOf(test, RULE), undefined)
    assert.equal(severityOf(spec, RULE), undefined)
  })

  it("não alcança a api", async () => {
    const rules = await severities(API_CONFIG, "src/modules/example/example.ts")
    assert.equal(severityOf(rules, RULE), undefined)
  })
})

describe("platform/no-raw-internal-anchor — alcance por caminho", () => {
  const RULE = "platform/no-raw-internal-anchor"

  it("resolve error em um .tsx de widget do web", async () => {
    const rules = await severities(
      WEB_CONFIG,
      "src/widgets/sidebar/ui/sidebar.tsx"
    )
    assert.equal(severityOf(rules, RULE), 2)
  })

  it("não resolve em shared/ui nem em teste", async () => {
    const kit = await severities(WEB_CONFIG, "src/shared/ui/link/link.tsx")
    const test = await severities(WEB_CONFIG, WEB_TEST_FILE)
    assert.equal(severityOf(kit, RULE), undefined)
    assert.equal(severityOf(test, RULE), undefined)
  })
})

describe("inline lint suppression is forbidden", () => {
  it("keeps reporting a rule an inline directive tries to switch off", async () => {
    const eslint = new ESLint({
      cwd: import.meta.dirname,
      overrideConfigFile: true,
      // Só o bloco global de `linterOptions` do base + uma regra de js: o resto
      // do base exige type info, que um texto avulso não tem.
      overrideConfig: [
        baseConfig.find((entry) => entry.linterOptions),
        { rules: { "no-debugger": "error" } },
      ],
    })
    const [result] = await eslint.lintText(
      `// eslint-${"disable"}-next-line no-debugger\ndebugger\n`,
      { filePath: "example.js" }
    )
    const ruleIds = result?.messages.map((message) => message.ruleId)
    assert.ok(ruleIds?.includes("no-debugger"))
  })
})
