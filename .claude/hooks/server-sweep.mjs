#!/usr/bin/env node
// Dev servers of THIS session (they inherit its CLAUDE_CODE_SESSION_ID), any checkout of
// this repo. Three modes (argv[2]):
//   arm   (SubagentStart): when the first agent of a batch starts, records which servers
//         are already alive (the user's, the main thread's).
//   sweep (SubagentStop): on the last agent's exit, terminates what appeared since — the
//         `pnpm dev` / `nest start --watch` a worker booted and never killed. While a
//         sibling still runs the sweep is deferred; an agent that dies without its stop
//         event is dropped from the batch after STALE_MIN.
//   end   (SessionEnd): terminates every server of the session (the backstop) and deletes
//         the session's `platform-*-<session_id>*` tmpdir state.
// Servers of another session or of the user's terminal never carry this session's id.
// Detection and killing in lib/dev-servers.mjs. A stop event never fails: every failure
// exits 0. PLATFORM_SERVER_SWEEP_OFF=1 disables the sweep. Harness tooling — not app code.
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, listServers, terminate } from "./lib/dev-servers.mjs"

process.on("uncaughtException", () => process.exit(0))

const STALE_MIN = 90
const MIN_SESSION_LENGTH = 8

const mode = process.argv[2]
const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()

const input = (() => {
  try {
    return JSON.parse(readFileSync(0, "utf8")) ?? {}
  } catch {
    return {}
  }
})()

if (process.env.PLATFORM_SERVER_SWEEP_OFF === "1") process.exit(0)

const session =
  typeof input.session_id === "string" && input.session_id
    ? input.session_id
    : (process.env.CLAUDE_CODE_SESSION_ID ?? "")
if (!session) process.exit(0)

const say = (systemMessage) => console.log(JSON.stringify({ systemMessage }))

if (mode === "end") {
  const killed = listServers(projectDir, { session })
    .filter(terminate)
    .map(describe)
  if (killed.length > 0)
    say(`Orphan dev server terminated: ${killed.join(", ")}.`)
  clearSessionState()
  process.exit(0)
}

function clearSessionState() {
  const safe = session.replace(/[^A-Za-z0-9_-]/g, "_")
  if (safe.length < MIN_SESSION_LENGTH) return
  const mine = new RegExp(`^platform-.*-${safe}(?:[-.]|$)`)
  try {
    for (const name of readdirSync(tmpdir())) {
      if (mine.test(name)) rmSync(path.join(tmpdir(), name), { force: true })
    }
  } catch {
    // best-effort cleanup only
  }
}

const agent =
  input.agent_id ??
  /agent-([^/\\]+)\.jsonl$/.exec(
    String(input.agent_transcript_path ?? input.transcript_path ?? "")
  )?.[1]
if (typeof agent !== "string") process.exit(0)

const stateFile = path.join(tmpdir(), `platform-servers-${session}.json`)

const readState = () => {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8"))
  } catch {
    return { live: [] }
  }
}

const writeState = (state) => {
  try {
    writeFileSync(stateFile, JSON.stringify(state))
  } catch {
    // without state the rule degrades to "never sweep" — SessionEnd still cleans
  }
}

const fresh = (live) => {
  const floor = Date.now() - STALE_MIN * 60 * 1000
  return (live ?? []).filter((entry) => (entry.at ?? 0) > floor)
}

const state = readState()
const live = fresh(state.live).filter((entry) => entry.agent !== agent)

if (mode === "arm") {
  const baseline =
    live.length > 0 && Array.isArray(state.baseline)
      ? state.baseline
      : listServers(projectDir, { session }).map((server) => server.pid)
  writeState({ baseline, live: [...live, { agent, at: Date.now() }] })
  process.exit(0)
}

if (mode !== "sweep" || !Array.isArray(state.baseline)) process.exit(0)

// Claude Code also fires SubagentStop for its own helper invocations while an agent runs
// (empty agent_type, no transcript); sweeping on one would kill a working agent's server.
if (!input.agent_type && !input.agent_transcript_path) process.exit(0)

// A sibling still runs: it owns the sweep when it exits.
if (live.length > 0) {
  writeState({ ...state, live })
  process.exit(0)
}

const known = new Set(state.baseline)
const killed = listServers(projectDir, { session })
  .filter((server) => !known.has(server.pid))
  .filter((server) => server.detached || server.worktree)
  .filter(terminate)
  .map(describe)

writeState({ live: [] })

if (killed.length > 0)
  say(`Server left behind by the subagent, terminated: ${killed.join(", ")}.`)
