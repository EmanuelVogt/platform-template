import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  checkAgainstBase,
  checkTagRanges,
  checkWhenOrdering,
  entriesAddedSince,
  parseJournal,
  readLockMigrationTags,
  reportMissingBase,
  resolveBaseRef,
  runJournalCheck,
} from "./check-journal"

import type { JournalEntry } from "./check-journal"

// Journal publicado em origin/main na v0.2, transcrito: a cadeia que o reset de
// baseline da v1 substitui. Maior `when` = 1797072480194 (0005).
const BASE: JournalEntry[] = [
  { idx: 0, when: 1787062300194, tag: "0000_platform_baseline" },
  { idx: 1, when: 1787062360194, tag: "0001_kernel_outbox_notify" },
  { idx: 2, when: 1787062420194, tag: "0002_auth_events_append_only" },
  { idx: 3, when: 1787062480194, tag: "0003_audit_trail" },
  { idx: 4, when: 1797062480194, tag: "0004_identity_serves_clients" },
  {
    idx: 5,
    when: 1797072480194,
    tag: "0005_attachment_generic_upload_profiles",
  },
]

const BASE_MAX_WHEN = 1797072480194

// Ref fixo: a mensagem não pode depender dos remotes do clone nem de
// PLATFORM_MAIN_BRANCH (a resolução dinâmica é coberta em `resolveBaseRef`).
const BASE_REF = "origin/main"

// A cadeia que o template distribui. Instalar entrada do catálogo acrescenta
// migrations depois destas — nunca antes, nunca no meio.
const KERNEL_TAGS = [
  "0000_kernel_baseline",
  "0001_kernel_outbox_notify",
] as const

// Formato que o drizzle-kit gera e pelo qual o migrator casa o .sql: índice de
// quatro dígitos + nome em snake_case.
const INSTALLED_TAG_RE = /^\d{4}_[a-z0-9]+(?:_[a-z0-9]+)*$/

function run(entries: JournalEntry[]): {
  problems: string[]
  warnings: string[]
} {
  const problems: string[] = []
  const warnings: string[] = []
  checkAgainstBase(entries, BASE, problems, warnings, BASE_REF)
  return { problems, warnings }
}

function branchJournal(): JournalEntry[] {
  const path = resolve(
    __dirname,
    "..",
    "..",
    "drizzle",
    "migrations",
    "meta",
    "_journal.json"
  )
  return parseJournal(readFileSync(path, "utf8"))
}

// O lock do produto, na raiz do monorepo; o template não tem lock.
function installedLockTags(): Set<string> {
  const path = resolve(
    __dirname,
    "..",
    "..",
    "..",
    "..",
    ".platform-modules.lock"
  )
  return readLockMigrationTags(
    existsSync(path) ? readFileSync(path, "utf8") : null
  )
}

describe("check-journal — ordem contra a base", () => {
  it("append com when abaixo do máximo da base falha, com mensagem e sugestão intactas", () => {
    const { problems, warnings } = run([
      ...BASE,
      { idx: 6, when: BASE_MAX_WHEN - 1, tag: "0006_nova" },
    ])

    expect(problems).toEqual([
      `0006_nova: when ${BASE_MAX_WHEN - 1} não passa do último de ${BASE_REF} (${BASE_MAX_WHEN}). ` +
        "A migration nasceria no passado e seria ignorada para sempre nos ambientes já migrados. " +
        "Use when 1797082480194.",
    ])
    expect(warnings).toEqual([])
  })

  it("append com when acima do máximo da base passa", () => {
    const { problems, warnings } = run([
      ...BASE,
      { idx: 6, when: BASE_MAX_WHEN + 1, tag: "0006_nova" },
    ])

    expect(problems).toEqual([])
    expect(warnings).toEqual([])
  })
})

describe("check-journal — isenção de reset de baseline", () => {
  // As migrations do kernel são o prefixo do journal, nessa ordem; instalar
  // entrada do catálogo acrescenta depois delas. O guard vale com zero ou N
  // entradas instaladas, então cobra prefixo e formato, nunca igualdade.
  it("kernel abre o journal e o que vem depois segue o formato de tag", () => {
    const entries = branchJournal()

    expect(
      entries.slice(0, KERNEL_TAGS.length).map((entry) => entry.tag)
    ).toEqual([...KERNEL_TAGS])
    expect(entries.map((entry) => entry.idx)).toEqual(
      entries.map((_, index) => index)
    )
    expect(
      entries
        .slice(KERNEL_TAGS.length)
        .map((entry) => entry.tag)
        .filter((tag) => !INSTALLED_TAG_RE.test(tag))
    ).toEqual([])

    const orderingProblems: string[] = []
    checkWhenOrdering(entries, orderingProblems)
    expect(orderingProblems).toEqual([])
  })

  it("reset deste branch passa e avisa quais entradas publicadas sumiram", () => {
    const entries = branchJournal()
    // É este retrocesso que torna a isenção de reset decisiva: sem ela a cadeia
    // do kernel nasceria no passado da base publicada.
    expect(
      entries
        .slice(0, KERNEL_TAGS.length)
        .every((entry) => entry.when < BASE_MAX_WHEN)
    ).toBe(true)

    const { problems, warnings } = run(entries)

    expect(problems).toEqual([])
    expect(warnings).toEqual([
      `reset de baseline detectado: 0000_kernel_baseline substitui a baseline de ${BASE_REF} e ` +
        "5 entrada(s) publicada(s) sumiram (0000_platform_baseline, 0002_auth_events_append_only, " +
        "0003_audit_trail, 0004_identity_serves_clients, 0005_attachment_generic_upload_profiles). " +
        `A cadeia publicada recomeça em vez de continuar, então a regra de ordem contra ${BASE_REF} ` +
        "não se aplica e foi pulada.",
    ])
  })

  it("baseline nova por cima da base inteira é append, não reset — segue falhando", () => {
    const { problems, warnings } = run([
      { idx: 0, when: 1787062300000, tag: "0000_kernel_baseline" },
      ...BASE.map((entry) => ({ ...entry, idx: entry.idx + 1 })),
    ])

    expect(warnings).toEqual([])
    expect(problems).toEqual([
      `0000_kernel_baseline: when 1787062300000 não passa do último de ${BASE_REF} (${BASE_MAX_WHEN}). ` +
        "A migration nasceria no passado e seria ignorada para sempre nos ambientes já migrados. " +
        "Use when 1797082480194.",
    ])
  })

  it("renomear só a baseline não é reset — segue falhando", () => {
    const renamed = BASE.map((entry) =>
      entry.idx === 0 ? { ...entry, tag: "0000_kernel_baseline" } : entry
    )

    const { problems, warnings } = run(renamed)

    expect(warnings).toEqual([])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(
      "0000_kernel_baseline: when 1787062300194 não passa do último"
    )
  })
})

describe("resolveBaseRef", () => {
  const gitWith =
    (remoteRefs: readonly string[], head: string | null = null) =>
    (args: readonly string[]): string | null => {
      if (args[0] === "symbolic-ref") return head
      const ref = args.at(-1) ?? ""
      return remoteRefs.includes(ref) ? "sha" : null
    }

  it("PLATFORM_MAIN_BRANCH vence tudo", () => {
    const git = gitWith(["refs/remotes/origin/main"], "origin/main")
    expect(resolveBaseRef(git, { PLATFORM_MAIN_BRANCH: "release" })).toBe(
      "origin/release"
    )
  })

  it("segue o alvo de origin/HEAD", () => {
    const git = gitWith(["refs/remotes/origin/main"], "origin/develop")
    expect(resolveBaseRef(git, {})).toBe("origin/develop")
  })

  it("sem origin/HEAD, prefere origin/develop a origin/main", () => {
    const git = gitWith([
      "refs/remotes/origin/main",
      "refs/remotes/origin/develop",
    ])
    expect(resolveBaseRef(git, {})).toBe("origin/develop")
  })

  it("template só com main resolve origin/main; só master resolve origin/master", () => {
    expect(resolveBaseRef(gitWith(["refs/remotes/origin/main"]), {})).toBe(
      "origin/main"
    )
    expect(resolveBaseRef(gitWith(["refs/remotes/origin/master"]), {})).toBe(
      "origin/master"
    )
  })

  it("nada encontrado cai em origin/main", () => {
    expect(resolveBaseRef(gitWith([]), {})).toBe("origin/main")
  })
})

describe("check-journal — faixa das tags", () => {
  const entry = (idx: number, tag: string): JournalEntry => ({
    idx,
    when: 1_000 + idx,
    tag,
  })
  const LOCK = JSON.stringify({
    modules: {
      identity: {
        migrations: ["0002_identity_baseline.sql", "0003_identity_hook.sql"],
      },
      tag: { migrations: [] },
      audit: {},
    },
  })

  function problemsOf(tags: string[], lockRaw: string | null): string[] {
    const problems: string[] = []
    checkTagRanges(
      tags.map((tag, idx) => entry(idx, tag)),
      readLockMigrationTags(lockRaw),
      problems
    )
    return problems
  }

  it("sem lock (o template) passam só kernel e produto >= 1000", () => {
    expect(
      problemsOf(
        ["0000_kernel_baseline", "0001_kernel_x", "1000_accounts"],
        null
      )
    ).toEqual([])
  })

  it("tag de produto com o índice do journal falha e nomeia o conserto", () => {
    const problems = problemsOf(["0000_kernel_baseline", "0002_accounts"], null)

    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain("0002_accounts: tag fora das faixas")
    expect(problems[0]).toContain("db:generate:product")
  })

  it("tag de entrada de catálogo registrada no lock passa", () => {
    expect(
      problemsOf(
        [
          "0000_kernel_baseline",
          "0002_identity_baseline",
          "0003_identity_hook",
        ],
        LOCK
      )
    ).toEqual([])
  })

  it("com lock, tag abaixo de 1000 fora do lock continua falhando", () => {
    expect(
      problemsOf(["0000_kernel_baseline", "0004_accounts"], LOCK)
    ).toHaveLength(1)
  })

  it("tag sem número falha", () => {
    expect(problemsOf(["accounts"], null)).toHaveLength(1)
  })

  it("o journal do repositório passa na regra, com as entradas do lock quando houver", () => {
    const problems: string[] = []
    checkTagRanges(branchJournal(), installedLockTags(), problems)
    expect(problems).toEqual([])
  })

  it("só as entradas novas contra a base entram na regra — histórico já aplicado não é renomeado", () => {
    const base = [entry(0, "0000_kernel_baseline"), entry(1, "0005_legacy")]
    const head = [...base, entry(2, "0006_accounts"), entry(3, "1000_billing")]

    expect(entriesAddedSince(head, base).map((e) => e.tag)).toEqual([
      "0006_accounts",
      "1000_billing",
    ])
    const problems: string[] = []
    checkTagRanges(entriesAddedSince(head, base), new Set(), problems)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain("0006_accounts")
  })
})

describe("reportMissingBase", () => {
  it("falha na CI: base ausente não pode virar passo verde", () => {
    const problems: string[] = []
    const warnings: string[] = []
    reportMissingBase("origin/main", { CI: "true" }, problems, warnings)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/fetch-depth: 0/)
    expect(warnings).toEqual([])
  })

  it("só avisa fora da CI", () => {
    const problems: string[] = []
    const warnings: string[] = []
    reportMissingBase("origin/main", {}, problems, warnings)
    expect(problems).toEqual([])
    expect(warnings).toHaveLength(1)
  })

  it("sem remote origin só avisa, mesmo na CI — não há base a comparar", () => {
    const problems: string[] = []
    const warnings: string[] = []
    reportMissingBase("origin/main", { CI: "true" }, problems, warnings, false)
    expect(problems).toEqual([])
    expect(warnings).toEqual([
      "origin/main não encontrado — a checagem contra a base não rodou (repositório sem remote origin)",
    ])
  })
})

describe("check-journal — runJournalCheck", () => {
  const KERNEL: JournalEntry = { idx: 0, when: 10, tag: "0000_kernel_baseline" }
  let root: string
  let printed: string[]

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "check-journal-"))
    printed = []
    for (const method of ["info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((line: string) => {
        printed.push(line)
      })
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })

  function check(
    entries: JournalEntry[],
    options: {
      base?: JournalEntry[] | null
      files?: string[]
      lock?: object
      env?: Record<string, string>
    } = {}
  ): { code: number; output: string } {
    mkdirSync(join(root, "meta"))
    writeFileSync(
      join(root, "meta", "_journal.json"),
      JSON.stringify({ entries })
    )
    for (const tag of options.files ?? entries.map((entry) => entry.tag)) {
      writeFileSync(join(root, `${tag}.sql`), "SELECT 1;")
    }
    const lockPath = join(root, "lock.json")
    if (options.lock) writeFileSync(lockPath, JSON.stringify(options.lock))
    const code = runJournalCheck({
      migrationsDir: root,
      lockPath,
      base: options.base === undefined ? [KERNEL] : options.base,
      baseRef: BASE_REF,
      env: options.env ?? {},
      originConfigured: true,
    })
    return { code, output: printed.join("\n") }
  }

  it("journal são sai com 0 e conta as migrations", () => {
    const { code, output } = check([
      KERNEL,
      { idx: 1, when: 20, tag: "1000_bookings" },
    ])
    expect(code).toBe(0)
    expect(output).toContain("2 migrations em ordem")
  })

  it("acusa entrada sem .sql e .sql fora do journal", () => {
    const { code, output } = check([KERNEL], { files: ["1000_orphan"] })
    expect(code).toBe(1)
    expect(output).toContain("0000_kernel_baseline: está no journal mas")
    expect(output).toContain("1000_orphan.sql: não está no journal")
  })

  it("migration de entrada só passa na faixa baixa quando o lock a conhece", () => {
    const entries = [KERNEL, { idx: 1, when: 20, tag: "0001_tag_baseline" }]
    expect(
      check(entries, {
        lock: { modules: { tag: { migrations: ["0001_tag_baseline.sql"] } } },
      }).code
    ).toBe(0)
  })

  it("a mesma migration sem lock é recusada", () => {
    const { code, output } = check([
      KERNEL,
      { idx: 1, when: 20, tag: "0001_tag_baseline" },
    ])
    expect(code).toBe(1)
    expect(output).toContain("tag fora das faixas")
  })

  it("base inalcançável avisa localmente", () => {
    const { code, output } = check([KERNEL], { base: null })
    expect(code).toBe(0)
    expect(output).toContain("aviso: origin/main não encontrado")
  })

  it("base inalcançável falha na CI", () => {
    expect(check([KERNEL], { base: null, env: { CI: "true" } }).code).toBe(1)
  })
})
