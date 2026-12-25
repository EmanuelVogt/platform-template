#!/usr/bin/env node
// PreToolUse(Bash): a heavy run (a whole test suite, typecheck, lint, build, dev,
// install, and a `git push`, whose pre-push hook runs the gate) waits its turn
// while the machine is already busy. Several Claude tabs coexist fine; several
// suites do not — the sibling harness this was ported from ran its box out of
// memory with parallel vitest runs; a saturated machine also makes a gate lie
// (a red that is only contention).
// Scoped runs are never gated (lib/heavy-command.mjs): `test:locks` and a runner
// given a file run in seconds and coexist.
// The queue lives inside the hook: the call blocks here, polling, until the
// machine is free by the guard's own rules, then claims the start slot and
// returns. No dialog and no round-trip — a hook "ask" stalls whoever waits on the
// agent (2026-09-14: a worker's scoped gate froze a full-cycle wave on a dialog
// nobody was there to answer, on the sibling harness), and a "deny" costs the agent
// a turn and a retry it does not always make. Caps: WAIT_JOBS_MIN while a run is
// alive (it ends), then WAIT_PRESSURE_MIN when only load or memory holds the box (dev
// servers and Docker do not end soon); past the cap the decision is "deny", with
// the way out in the reason. The hook's `timeout` in settings.json must stay above
// the two caps added up: a timed-out PreToolUse hook does not block.
// Two independent triggers:
//   1. another heavy run alive in ANY checkout of this machine — a real
//      runner process, by executable and CPU, never a shell that mentions one
//      (lib/heavy-runs.mjs);
//   2. the machine under pressure — load average above the core count, or free
//      memory below a floor — which catches load the patterns do not know about.
// A dev server (turbo/pnpm dev, next dev, nest start --watch, tsc --watch) and
// the turbo daemon are long-lived by design and never count as a running heavy job;
// starting one is still gated, because it competes with a suite in flight.
// CLI: `node heavy-run-guard.mjs --wait [minutes]` blocks until the machine is
// free by the same rules (exit 0) or the deadline passes (exit 1, default 10);
// `--max-wait <minutes>` caps the in-hook queue (tests pass 0).
// Override: `PLATFORM_HEAVY_GUARD_OFF=1` in the user's own shell environment turns the
// guard off; typing it in front of a command does nothing.
// Harness tooling — not app code.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { heavyStatement } from "./lib/heavy-command.mjs"
import {
  claimSlot,
  describeJobs,
  meminfoFreePct,
  readProcesses,
  scanJobs,
  slotHeld,
} from "./lib/heavy-runs.mjs"

const LOAD_FACTOR = 1.2
const MEM_FREE_PCT_MIN = 25
const WAIT_JOBS_MIN = 10
const WAIT_PRESSURE_MIN = 2
const WAIT_DEFAULT_MIN = 10
const POLL_MS = 5_000
const WAIT_POLL_MS = 15_000
const OVERRIDE = "PLATFORM_HEAVY_GUARD_OFF"

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

process.on("uncaughtException", () => process.exit(0))
process.on("unhandledRejection", () => process.exit(0))

if (process.env[OVERRIDE] === "1") process.exit(0)

// free-memory percentage: MemAvailable on Linux, memory_pressure on macOS;
// 100 (no pressure) where neither answers. Swap usage is not usable here: macOS
// keeps gigabytes of swap allocated long after the pressure that caused it is gone.
const memFreePct = () => {
  try {
    const pct = meminfoFreePct(readFileSync("/proc/meminfo", "utf8"))
    if (pct !== null) return pct
  } catch {
    // not Linux: ask macOS below
  }
  try {
    const report = execFileSync("memory_pressure", ["-Q"], {
      encoding: "utf8",
      timeout: 2000,
    })
    return Number(report.match(/free percentage:\s*(\d+)%/)?.[1] ?? 100)
  } catch {
    return 100
  }
}

// what keeps the machine busy right now — the single source of truth for the
// queue and for `--wait`, so "free" means the same thing in both
const busy = (owner) => {
  const jobs = scanJobs(readProcesses()).filter((job) => !job.idle)
  const cores = os.cpus().length || 1
  const load = os.loadavg()[0]
  const memFree = memFreePct()
  const pressure = []
  if (load > cores * LOAD_FACTOR)
    pressure.push(`load average ${load.toFixed(1)} on ${cores} cores`)
  if (memFree < MEM_FREE_PCT_MIN)
    pressure.push(`only ${memFree}% of memory free`)
  const slot = slotHeld(owner)
  return {
    jobs,
    pressure,
    slot,
    free: jobs.length === 0 && pressure.length === 0 && !slot,
  }
}

const describe = ({ jobs, pressure, slot }) => {
  const lines = jobs.length > 0 ? [describeJobs(jobs)] : []
  if (pressure.length > 0)
    lines.push(`  • machine under pressure: ${pressure.join(", ")}`)
  if (slot) lines.push("  • another heavy run was just cleared to start")
  return lines.join("\n")
}

// `--wait [minutes]`: block until the machine is free by the guard's own rules
const wait = () => {
  const minutes = Number(process.argv[3]) || WAIT_DEFAULT_MIN
  const deadline = Date.now() + minutes * 60_000
  const poll = () => {
    const state = busy()
    if (state.free) {
      process.stdout.write(
        "Machine free — repeat the command that was blocked.\n"
      )
      process.exit(0)
    }
    if (Date.now() >= deadline) {
      process.stdout.write(
        `Machine still busy after ${minutes} min:\n${describe(state)}\nDo not insist: report to the orchestrator or the user.\n`
      )
      process.exit(1)
    }
    setTimeout(poll, WAIT_POLL_MS)
  }
  poll()
}

const maxWaitArg = () => {
  const i = process.argv.indexOf("--max-wait")
  return i === -1 ? Infinity : Number(process.argv[i + 1]) || 0
}

const deny = (heavy, state, waitedMin) => {
  const risk =
    state.jobs.length > 0
      ? `Two heavy runs at once is what runs this machine out of memory. And on a contended
machine the result is not reliable: the gate can go red for lack of CPU with nothing
wrong in the code.`
      : `With the machine in this state the result is not reliable: the gate can go red for lack
of CPU with nothing wrong in the code — and this is how it runs out of memory.`
  const waited =
    waitedMin >= 1 ? ` — still busy after a ${waitedMin} min wait` : ""
  const waitCmd = `node "${path.resolve(process.argv[1])}" --wait 30`

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `Heavy command blocked — the machine is busy${waited}.
Command:
  ${heavy.length > 120 ? `${heavy.slice(0, 120)}…` : heavy}
Busy right now:
${describe(state)}

${risk}

How to proceed:
  1. Move on with what does not depend on this command and repeat it later: the guard
     waits again (up to ${WAIT_JOBS_MIN} min behind a live run, ${WAIT_PRESSURE_MIN} min on load alone) and clears it by itself.
  2. To wait longer without spending a turn: \`${waitCmd}\` in the background blocks until
     the machine is free (exit 0); then repeat this same command.
  3. If a pinpoint answer is enough, name the test file — \`pnpm vitest run --project api|web <file>\`
     — or run \`pnpm test:locks\`: neither is ever blocked.
  If it stays busy, report instead of insisting.`,
      },
    })
  )
}

// the queue: poll until the machine is free AND the start slot is ours; past the
// cap for the current kind of occupation, deny with the way out
const guard = async () => {
  let data
  try {
    data = JSON.parse(readFileSync(0, "utf8"))
  } catch {
    return
  }

  const command = data.tool_input?.command
  if (typeof command !== "string") return

  const heavy = heavyStatement(command)
  if (!heavy) return

  const owner = `${data.session_id ?? process.ppid}:${data.agent_id ?? "main"}`
  const maxWait = maxWaitArg()
  const started = Date.now()
  // the load average outlives the run that raised it: load alone is timed from the
  // last poll that still saw a run, or a long wait would end in a deny
  let lastRunAt = started
  for (;;) {
    const state = busy(owner)
    if (state.free && claimSlot(owner)) return
    const now = Date.now()
    if (state.jobs.length > 0) lastRunAt = now
    const waitedMin = (now - started) / 60_000
    if (
      waitedMin >= maxWait ||
      (state.jobs.length > 0
        ? waitedMin >= WAIT_JOBS_MIN
        : (now - lastRunAt) / 60_000 >= WAIT_PRESSURE_MIN)
    ) {
      deny(heavy, state, Math.round(waitedMin))
      return
    }
    await sleep(state.free || state.slot ? 1_000 : POLL_MS)
  }
}

if (process.argv[2] === "--wait") wait()
else await guard()
