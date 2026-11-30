import { afterEach, describe, expect, it, vi } from "vitest"

import { applySharedTestEnv } from "../../../shared/test/env"
import { testDatabaseUrl } from "../../../shared/test/int/db"
import { withTestDb } from "../../../shared/test/int/with-test-db"

const MASTER_EMAIL = "Master.Bootstrap@Test.Local"
const STORED_EMAIL = MASTER_EMAIL.toLowerCase()

describe("seeds/bootstrap (int)", () => {
  const h = withTestDb({ schemas: ["identity", "_kernel"] })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    process.exitCode = undefined
  })

  /**
   * O script roda `main()` ao ser importado e não devolve a promise: o fim da
   * execução é o aviso que ele escreve em stdout (criado / já existe) ou o erro
   * em stderr. Módulo novo a cada chamada, como cada invocação one-off do prod.
   */
  async function runBootstrap(password: string): Promise<string> {
    // O processo de int não carrega a config do módulo: o script a lê do env,
    // como num one-off de prod, então o teste a fornece.
    vi.stubEnv("DATABASE_URL", testDatabaseUrl())
    applySharedTestEnv()
    // `env()` exige REDIS_URL; o bootstrap nunca abre conexão com ele.
    vi.stubEnv("REDIS_URL", "redis://localhost:6379")
    vi.stubEnv("MASTER_EMAIL", MASTER_EMAIL)
    vi.stubEnv("MASTER_PASSWORD", password)
    vi.resetModules()
    const lines: string[] = []
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      lines.push(String(chunk))
      return true
    })
    const stderr: string[] = []
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderr.push(String(chunk))
      return true
    })
    await import("./bootstrap.js")
    await vi.waitFor(
      () => {
        expect([...lines, ...stderr].join("")).toContain("[bootstrap-master]")
      },
      { timeout: 15_000 }
    )
    expect(stderr).toEqual([])
    vi.restoreAllMocks()
    return lines.join("")
  }

  async function masters(): Promise<
    { email: string; password_hash: string; access_profile: string }[]
  > {
    const { rows } = await h.pool.query<{
      email: string
      password_hash: string
      access_profile: string
    }>("SELECT email, password_hash, access_profile FROM identity.users")
    return rows
  }

  it("roda duas vezes: um só master, e a senha trocada entre as rodadas é preservada", async () => {
    expect(await runBootstrap("Primeira-Senha-Bootstrap-2026!")).toContain(
      "criado"
    )
    const afterFirst = await masters()
    expect(afterFirst).toHaveLength(1)
    expect(afterFirst[0]).toMatchObject({
      email: STORED_EMAIL,
      access_profile: "master",
    })

    await h.pool.query("UPDATE identity.users SET password_hash = $1", [
      "hash-trocado-pelo-fluxo-autenticado",
    ])

    expect(await runBootstrap("Outra-Senha-Do-Env-2026!")).toContain(
      "já existe"
    )
    const afterSecond = await masters()
    expect(afterSecond).toHaveLength(1)
    expect(afterSecond[0]?.password_hash).toBe(
      "hash-trocado-pelo-fluxo-autenticado"
    )
  })
})
