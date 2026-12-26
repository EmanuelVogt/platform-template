import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  generateProductMigration,
  nextProductNumber,
  readTags,
  renameGeneratedMigration,
} from "./generate-product"

const dirs: string[] = []

function migrationsDirWith(tags: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "generate-product-"))
  dirs.push(dir)
  mkdirSync(join(dir, "meta"))
  const entries = tags.map((tag, idx) => ({
    idx,
    version: "7",
    when: 1_000 + idx,
    tag,
    breakpoints: true,
  }))
  writeFileSync(
    join(dir, "meta", "_journal.json"),
    JSON.stringify({ version: "7", dialect: "postgresql", entries }, null, 2)
  )
  for (const [idx, tag] of tags.entries()) {
    writeFileSync(join(dir, `${tag}.sql`), `-- ${tag}`)
    writeFileSync(
      join(dir, "meta", `${String(idx).padStart(4, "0")}_snapshot.json`),
      "{}"
    )
  }
  return dir
}

describe("generate-product — próximo número de produto", () => {
  it("começa em 1000 quando não há migration de produto", () => {
    expect(nextProductNumber(["0000_kernel_baseline", "0002_x"])).toBe(1000)
  })

  it("continua depois da maior de produto, ignorando kernel e entradas", () => {
    expect(
      nextProductNumber(["0000_kernel_baseline", "0005_x", "1000_a", "1003_b"])
    ).toBe(1004)
  })
})

describe("generate-product — renomeio da migration gerada", () => {
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true })
  })

  it("renomeia .sql e tag para 1000+, deixando idx, when e snapshot", () => {
    const dir = migrationsDirWith(["0000_kernel_baseline", "0001_kernel_x"])
    const previous = readTags(dir)
    // O que o drizzle-kit faria: 0002_accounts + snapshot 0002.
    const journalPath = join(dir, "meta", "_journal.json")
    const journal = JSON.parse(readFileSync(journalPath, "utf8"))
    journal.entries.push({
      idx: 2,
      version: "7",
      when: 5_000,
      tag: "0002_accounts",
      breakpoints: true,
    })
    writeFileSync(journalPath, JSON.stringify(journal, null, 2))
    writeFileSync(join(dir, "0002_accounts.sql"), "-- accounts")
    writeFileSync(join(dir, "meta", "0002_snapshot.json"), "{}")

    expect(renameGeneratedMigration(dir, previous)).toBe("1000_accounts")

    expect(existsSync(join(dir, "0002_accounts.sql"))).toBe(false)
    expect(readFileSync(join(dir, "1000_accounts.sql"), "utf8")).toBe(
      "-- accounts"
    )
    expect(existsSync(join(dir, "meta", "0002_snapshot.json"))).toBe(true)
    const after = JSON.parse(readFileSync(journalPath, "utf8"))
    expect(after.entries[2]).toEqual({
      idx: 2,
      version: "7",
      when: 5_000,
      tag: "1000_accounts",
      breakpoints: true,
    })
    expect(
      after.entries.slice(0, 2).map((e: { tag: string }) => e.tag)
    ).toEqual(["0000_kernel_baseline", "0001_kernel_x"])
  })

  it("usa o próximo número livre quando já existe migration de produto", () => {
    const dir = migrationsDirWith(["0000_kernel_baseline", "1000_a", "0002_b"])
    const previous = ["0000_kernel_baseline", "1000_a"]

    expect(renameGeneratedMigration(dir, previous)).toBe("1001_b")
    expect(existsSync(join(dir, "1001_b.sql"))).toBe(true)
  })

  it("falha quando o drizzle-kit não registrou migration nova", () => {
    const dir = migrationsDirWith(["0000_kernel_baseline"])

    expect(() => renameGeneratedMigration(dir, readTags(dir))).toThrow(
      /exatamente 1 migration nova, registrou 0/
    )
  })
})

describe("generate-product — comando", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true })
  })

  it.each([undefined, "Com-Hifen", "1_numero"])(
    "nome %j mostra o uso e não gera nada",
    (name) => {
      const usage = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined)
      const generate = vi.fn()
      const dir = migrationsDirWith(["0000_kernel_baseline"])

      expect(generateProductMigration(dir, name, generate)).toBe(1)

      expect(generate).not.toHaveBeenCalled()
      expect(usage).toHaveBeenCalledWith(expect.stringContaining("uso:"))
    }
  )

  it("gera com o nome pedido e entrega o arquivo na faixa do produto", () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    const dir = migrationsDirWith(["0000_kernel_baseline"])
    const generate = (name: string): void => {
      const path = join(dir, "meta", "_journal.json")
      const journal = JSON.parse(readFileSync(path, "utf8")) as {
        entries: object[]
      }
      journal.entries.push({ idx: 1, when: 2_000, tag: `0001_${name}` })
      writeFileSync(path, JSON.stringify(journal))
      writeFileSync(join(dir, `0001_${name}.sql`), "-- nova")
    }

    expect(generateProductMigration(dir, "bookings", generate)).toBe(0)

    expect(readTags(dir)).toEqual(["0000_kernel_baseline", "1000_bookings"])
    expect(existsSync(join(dir, "1000_bookings.sql"))).toBe(true)
  })
})
