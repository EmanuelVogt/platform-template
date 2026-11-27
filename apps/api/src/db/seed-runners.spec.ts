import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { findSeedRunners, runSeeds } from "./seed-runners"

function makeApi(withRunner: string[], withoutRunner: string[] = []): string {
  const apiDir = mkdtempSync(join(tmpdir(), "seed-runners-"))
  for (const name of withRunner) {
    const dir = join(apiDir, "src", "modules", name, "testing", "seeds")
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "run.ts"), "")
  }
  for (const name of withoutRunner) {
    mkdirSync(join(apiDir, "src", "modules", name, "seeds"), {
      recursive: true,
    })
    writeFileSync(
      join(apiDir, "src", "modules", name, "seeds", "bootstrap.ts"),
      ""
    )
  }
  return apiDir
}

function harness(apiDir: string, nodeEnv?: string, failOn?: string) {
  const ran: string[] = []
  const lines: string[] = []
  const code = runSeeds({
    apiDir,
    nodeEnv,
    exec: (file) => {
      ran.push(file)
      return failOn && file.includes(`/${failOn}/`) ? 2 : 0
    },
    write: (line) => lines.push(line),
  })
  return { code, ran, output: lines.join("") }
}

describe("findSeedRunners", () => {
  it("devolve só testing/seeds/run.ts, nunca o seeds/ de boot de produção", () => {
    const apiDir = makeApi(["beta", "alpha"], ["gamma"])
    expect(findSeedRunners(join(apiDir, "src", "modules"))).toEqual([
      join(apiDir, "src/modules/alpha/testing/seeds/run.ts"),
      join(apiDir, "src/modules/beta/testing/seeds/run.ts"),
    ])
  })

  it("devolve lista vazia quando src/modules não existe", () => {
    expect(findSeedRunners(join(tmpdir(), "nao-existe-seed"))).toEqual([])
  })
})

describe("runSeeds", () => {
  it("falha com mensagem clara, sem executar nada, quando nenhum módulo traz seed", () => {
    const { code, ran, output } = harness(makeApi([], ["gamma"]))
    expect(code).toBe(1)
    expect(ran).toEqual([])
    expect(output).toContain(
      "nenhum módulo instalado fornece seed de dev (procurado: src/modules/*/testing/seeds/run.ts)"
    )
  })

  it("roda o único runner instalado", () => {
    const apiDir = makeApi(["alpha"])
    const { code, ran } = harness(apiDir, "development")
    expect(code).toBe(0)
    expect(ran).toEqual([
      join(apiDir, "src/modules/alpha/testing/seeds/run.ts"),
    ])
  })

  it("roda vários runners em ordem alfabética do módulo", () => {
    const apiDir = makeApi(["zeta", "alpha", "mid"])
    const { code, ran, output } = harness(apiDir, "test")
    expect(code).toBe(0)
    expect(ran).toEqual(
      ["alpha", "mid", "zeta"].map((m) =>
        join(apiDir, `src/modules/${m}/testing/seeds/run.ts`)
      )
    )
    expect(output).toContain("[seed] 3 seed(s) aplicado(s)")
  })

  it("para no primeiro runner que falha e devolve 1", () => {
    const apiDir = makeApi(["alpha", "beta", "zeta"])
    const { code, ran, output } = harness(apiDir, "development", "beta")
    expect(code).toBe(1)
    expect(ran).toHaveLength(2)
    expect(output).toContain(
      "[seed] src/modules/beta/testing/seeds/run.ts falhou (status 2)"
    )
  })

  it("trata NODE_ENV ausente como development", () => {
    expect(harness(makeApi(["alpha"])).code).toBe(0)
  })

  it.each(["production", "staging"])(
    "recusa NODE_ENV=%s sem executar nenhum runner",
    (env) => {
      const { code, ran, output } = harness(makeApi(["alpha"]), env)
      expect(code).toBe(1)
      expect(ran).toEqual([])
      expect(output).toContain(`bloqueado em NODE_ENV=${env}`)
    }
  )
})
