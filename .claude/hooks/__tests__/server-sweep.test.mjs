import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import assert from "node:assert/strict"
import { baseEnv, runHook } from "./run-hook.mjs"
import { SERVER_PATTERNS } from "../lib/dev-servers.mjs"

const SESSION = "session-under-test"
// pids no live process holds (Linux pid_max is 4194304); dry-run signals nothing anyway
const PID = 4194001

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.email=hook@test", "-c", "user.name=hook", ...args],
    {
      cwd,
      stdio: "ignore",
      env: baseEnv,
    }
  )

// a pnpm workspace with one commit and real linked worktrees under .worktrees/x
// and .claude/worktrees/y
function makeWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "kill-orphan-"))
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - 'apps/*'\n")
  git(root, "init", "-q")
  git(root, "add", "pnpm-workspace.yaml")
  git(root, "commit", "-q", "-m", "init")
  git(
    root,
    "worktree",
    "add",
    "-q",
    join(root, ".worktrees", "x"),
    "-b",
    "feat/x"
  )
  mkdirSync(join(root, ".claude", "worktrees"), { recursive: true })
  git(
    root,
    "worktree",
    "add",
    "-q",
    join(root, ".claude", "worktrees", "y"),
    "-b",
    "feat/y"
  )
  return root
}

const withWorkspace = (fn) => {
  const root = makeWorkspace()
  try {
    fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// one injected `ps` row: pid ppid tty cwd session command
const row = (pid, ppid, tty, cwd, session, command) =>
  [pid, ppid, tty, cwd, session, command].join("\t")

const next = (dir) =>
  `node ${dir}/node_modules/.bin/../next/dist/bin/next dev -p 3001`
const nest = (dir) =>
  `node ${dir}/apps/api/node_modules/.bin/../@nestjs/cli/bin/nest.js start --watch`

const killOrphans = (root, rows, input = { session_id: SESSION }) =>
  runHook("server-sweep", input, {
    args: ["end"],
    env: {
      CLAUDE_PROJECT_DIR: root,
      PLATFORM_PS_OUTPUT: rows.join("\n"),
      PLATFORM_KILL_DRY_RUN: "1",
    },
  })

const killedPids = (stdout) =>
  stdout
    ? [...JSON.parse(stdout).systemMessage.matchAll(/ (\d+) \(/g)].map((m) =>
        Number(m[1])
      )
    : []

test("server-sweep end: this session's next dev in a worktree and nest in the main checkout", () => {
  withWorkspace((root) => {
    const wt = join(root, ".worktrees", "x")
    const { code, stdout } = killOrphans(root, [
      row(PID, 1, "?", join(wt, "apps", "web"), SESSION, next(wt)),
      row(PID + 1, 1, "?", join(root, "apps", "api"), SESSION, nest(root)),
    ])

    assert.equal(code, 0)
    assert.deepEqual(killedPids(stdout), [PID, PID + 1])
    assert.match(stdout, /next \d+ \(x\)/)
  })
})

test("server-sweep end: a server in a .claude/worktrees checkout is still a server", () => {
  withWorkspace((root) => {
    const wt = join(root, ".claude", "worktrees", "y")
    const { stdout } = killOrphans(root, [
      row(PID, 1, "?", join(wt, "apps", "web"), SESSION, next(wt)),
    ])

    assert.deepEqual(killedPids(stdout), [PID])
  })
})

test("server-sweep end: the pnpm dev wrapper owns the family — one kill per family", () => {
  withWorkspace((root) => {
    const api = join(root, "apps", "api")
    const { stdout } = killOrphans(root, [
      row(
        PID,
        1,
        "?",
        api,
        SESSION,
        "node /opt/pnpm/bin/pnpm.cjs --filter api dev"
      ),
      row(
        PID + 1,
        PID,
        "?",
        api,
        SESSION,
        `node ${root}/node_modules/concurrently/dist/bin/concurrently.js -n nest,types -c green,yellow nest start --watch tsc --noEmit --watch --preserveWatchOutput`
      ),
      row(PID + 2, PID + 1, "?", api, SESSION, nest(root)),
      row(
        PID + 3,
        PID + 1,
        "?",
        api,
        SESSION,
        `node ${root}/node_modules/typescript/bin/tsc --noEmit --watch --preserveWatchOutput`
      ),
    ])

    assert.deepEqual(killedPids(stdout), [PID])
  })
})

test("server-sweep end: skips a server another session or the user's terminal started", () => {
  withWorkspace((root) => {
    const wt = join(root, ".worktrees", "x")
    const { code, stdout } = killOrphans(root, [
      row(PID, 1, "?", wt, "another-session", next(wt)),
      row(PID + 1, 1, "pts/3", root, "", next(root)),
    ])

    assert.equal(code, 0)
    assert.equal(stdout, "")
  })
})

test("server-sweep end: skips this session's server in another repository", () => {
  withWorkspace((root) => {
    withWorkspace((other) => {
      const { stdout } = killOrphans(root, [
        row(PID, 1, "?", other, SESSION, next(other)),
      ])

      assert.equal(stdout, "")
    })
  })
})

test("server-sweep end: skips an unrelated process of this session", () => {
  withWorkspace((root) => {
    const { stdout } = killOrphans(root, [
      row(PID, 1, "?", root, SESSION, "vim some-file.ts"),
    ])

    assert.equal(stdout, "")
  })
})

test("server-sweep end: a shell or pgrep that mentions vite's entry is never a server; node on the entry is", () => {
  withWorkspace((root) => {
    const web = join(root, "apps", "web")
    const { code, stdout } = killOrphans(root, [
      row(PID, 1, "?", web, SESSION, "zsh -c 'pgrep -f vite/bin/vite.js'"),
      row(PID + 1, PID, "?", web, SESSION, "pgrep -f vite/bin/vite.js"),
      row(
        PID + 2,
        1,
        "?",
        web,
        SESSION,
        `/bin/zsh -c node ${web}/node_modules/vite/bin/vite.js`
      ),
      row(PID + 3, 1, "?", web, SESSION, "grep -E vite/bin/vite.js"),
      row(
        PID + 4,
        1,
        "?",
        web,
        SESSION,
        `node ${root}/node_modules/.bin/../vite/bin/vite.js --host`
      ),
    ])

    assert.equal(code, 0)
    assert.deepEqual(killedPids(stdout), [PID + 4])
  })
})

test("server-sweep end: no session id, empty or malformed ps output exits 0", () => {
  withWorkspace((root) => {
    const line = row(PID, 1, "?", root, SESSION, next(root))
    const noSession = runHook(
      "server-sweep",
      {},
      {
        args: ["end"],
        env: {
          CLAUDE_PROJECT_DIR: root,
          CLAUDE_CODE_SESSION_ID: "",
          PLATFORM_PS_OUTPUT: line,
          PLATFORM_KILL_DRY_RUN: "1",
        },
      }
    )
    assert.equal(noSession.code, 0)
    assert.equal(noSession.stdout, "")

    const garbage = killOrphans(root, ["garbage line with no tabs"])
    assert.equal(garbage.code, 0)
    assert.equal(garbage.stdout, "")
  })
})

test("server-sweep end: malformed stdin exits 0 silently", () => {
  const { code, stdout, stderr } = runHook("server-sweep", "not json", {
    args: ["end"],
    env: {
      CLAUDE_CODE_SESSION_ID: "",
      PLATFORM_PS_OUTPUT: "",
      PLATFORM_KILL_DRY_RUN: "1",
    },
  })

  assert.equal(code, 0)
  assert.equal(stdout, "")
  assert.equal(stderr, "")
})

test("server-sweep sweep: sweeps a detached server of this session (Linux tty `?`), never the user's terminal", () => {
  withWorkspace((root) => {
    const session = `${SESSION}-sweep-${process.pid}`
    const env = (rows) => ({
      CLAUDE_PROJECT_DIR: root,
      PLATFORM_PS_OUTPUT: rows.join("\n"),
      PLATFORM_KILL_DRY_RUN: "1",
      PLATFORM_SERVER_SWEEP_OFF: "",
    })
    const event = {
      session_id: session,
      agent_id: "a1",
      agent_type: "general-purpose",
    }
    try {
      const arm = runHook("server-sweep", event, {
        env: env([]),
        args: ["arm"],
      })
      assert.equal(arm.code, 0)

      const sweep = runHook(
        "server-sweep",
        { ...event, agent_transcript_path: "/x/subagents/agent-a1.jsonl" },
        {
          env: env([
            row(PID, 1, "?", join(root, "apps", "api"), session, nest(root)),
            row(
              PID + 1,
              1,
              "pts/4",
              join(root, "apps", "web"),
              session,
              next(root)
            ),
          ]),
          args: ["sweep"],
        }
      )
      assert.equal(sweep.code, 0)
      assert.deepEqual(killedPids(sweep.stdout), [PID])
    } finally {
      rmSync(join(tmpdir(), `platform-servers-${session}.json`), {
        force: true,
      })
    }
  })
})

test(
  "server-sweep end: reads the session id of a live process from /proc",
  { skip: process.platform !== "linux" },
  async () => {
    const root = makeWorkspace()
    const bin = join(root, "node_modules", "next", "dist", "bin")
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, "next"), "setInterval(() => {}, 1000)\n")
    // double fork: the server is orphaned, as an agent's background server is
    // once its shell returns, instead of hanging under this test runner
    const spawnServer = (session) =>
      Number(
        execFileSync(
          "sh",
          [
            "-c",
            'nohup "$0" "$1" dev -p 3001 >/dev/null 2>&1 & echo $!',
            process.execPath,
            join(bin, "next"),
          ],
          {
            cwd: root,
            env: { ...baseEnv, CLAUDE_CODE_SESSION_ID: session },
            encoding: "utf8",
          }
        ).trim()
      )
    const mine = spawnServer(`${SESSION}-live`)
    const theirs = spawnServer("another-session")
    const stop = (pid) => {
      try {
        process.kill(pid, "SIGKILL")
      } catch {
        // already gone
      }
    }
    try {
      await new Promise((resolve) => setTimeout(resolve, 300))
      const { code, stdout } = runHook(
        "server-sweep",
        { session_id: `${SESSION}-live` },
        {
          args: ["end"],
          env: { CLAUDE_PROJECT_DIR: root, PLATFORM_KILL_DRY_RUN: "1" },
        }
      )

      assert.equal(code, 0)
      assert.deepEqual(killedPids(stdout), [mine])
    } finally {
      stop(mine)
      stop(theirs)
      rmSync(root, { recursive: true, force: true })
    }
  }
)

test("server-sweep end: deletes this session's platform-* tmp state and nothing else", () => {
  const session = `cleanup-${process.pid}-${Date.now()}`
  const mine = [
    join(tmpdir(), `platform-backend-protocol-${session}-main`),
    join(tmpdir(), `platform-backend-conformance-${session}-main.json`),
    join(tmpdir(), `platform-tripwires-${session}`),
  ]
  const others = [
    join(tmpdir(), `platform-tripwires-${session}x`),
    join(tmpdir(), `unrelated-${session}`),
  ]
  for (const file of [...mine, ...others]) writeFileSync(file, "1")
  try {
    const { code } = runHook(
      "server-sweep",
      { session_id: session },
      {
        args: ["end"],
        env: { PLATFORM_PS_OUTPUT: "", PLATFORM_KILL_DRY_RUN: "1" },
      }
    )
    assert.equal(code, 0)
    for (const file of mine) assert.equal(existsSync(file), false, file)
    for (const file of others) assert.equal(existsSync(file), true, file)
  } finally {
    for (const file of [...mine, ...others]) rmSync(file, { force: true })
  }
})

// the root package.json test lines, verbatim, and their `ps` form under pnpm
const ONE_SHOT_VITEST = [
  "vitest run --config vitest.integration.mts --project api-int",
  "vitest run --config vitest.integration.mts --project api-e2e",
  "vitest run --config vitest.integration.mts",
  "vitest run --config vitest.coverage.mts --coverage",
]
const VITEST_MJS =
  "/repo/node_modules/.pnpm/vitest@3.2.4/node_modules/vitest/vitest.mjs"

const isServerCommand = (command) =>
  SERVER_PATTERNS.some((pattern) => pattern.test(command))

test("SERVER_PATTERNS: one-shot vitest runs naming vitest.*.mts configs are not servers", () => {
  for (const line of ONE_SHOT_VITEST) {
    const psLine = `node ${VITEST_MJS} ${line.replace(/^vitest /, "")}`
    for (const command of [line, psLine, `pnpm ${line}`]) {
      assert.equal(isServerCommand(command), false, command)
    }
  }
})

test("SERVER_PATTERNS: bare vitest, --watch and the vitest.mjs entry without run stay watchers", () => {
  for (const command of [
    "vitest",
    "vitest --watch",
    "pnpm vitest",
    "pnpm vitest --project api",
    `node ${VITEST_MJS}`,
    `node ${VITEST_MJS} --config vitest.integration.mts`,
  ]) {
    assert.equal(isServerCommand(command), true, command)
  }
})

test("SERVER_PATTERNS: vite and next named only inside a file name or path are not servers", () => {
  for (const command of [
    "node /repo/scripts/lint.mjs --config vite.config.ts",
    "node /repo/node_modules/vite/bin/vite.js build --config vite.config.ts",
    "node /repo/scripts/check-next-config.mjs next.config.ts",
    "node /repo/node_modules/next/dist/bin/next build",
  ]) {
    assert.equal(isServerCommand(command), false, command)
  }
})

test("server-sweep end: a background vitest run with an integration config survives; a bare watcher does not", () => {
  withWorkspace((root) => {
    const vitestMjs = `${root}/node_modules/vitest/vitest.mjs`
    const { stdout } = killOrphans(root, [
      row(
        PID,
        1,
        "?",
        root,
        SESSION,
        `node ${vitestMjs} run --config vitest.integration.mts --project api-e2e`
      ),
      row(PID + 1, 1, "?", root, SESSION, `node ${vitestMjs}`),
    ])

    assert.deepEqual(killedPids(stdout), [PID + 1])
  })
})
