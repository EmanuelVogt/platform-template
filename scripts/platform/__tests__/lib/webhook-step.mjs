import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

// Runs the deploy-webhook `run:` script with a `curl` stub that answers the HTTP
// codes in order (one per call), so the 2xx rule is exercised, not just grepped.
function runWebhookStep(script, webhooks, codes) {
  const dir = mkdtempSync(path.join(tmpdir(), "webhook-step-"))
  const curl = path.join(dir, "curl")
  writeFileSync(
    curl,
    `#!/bin/bash\ncount_file="${dir}/count"\nn=$(cat "$count_file" 2>/dev/null || echo 0)\ncodes=(${codes.join(" ")})\necho $((n + 1)) > "$count_file"\nif [ "\${codes[$n]}" = "fail" ]; then exit 7; fi\nprintf '%s' "\${codes[$n]}"\n`
  )
  chmodSync(curl, 0o755)
  return spawnSync("bash", ["-e", "-c", script], {
    env: { PATH: `${dir}:${process.env.PATH}`, DEPLOY_WEBHOOK: webhooks },
    encoding: "utf8",
  })
}

export function assertEveryWebhookMustAnswer2xx(script) {
  const one = runWebhookStep(script, "https://hook.test/a", [200])
  assert.equal(one.status, 0, "a single 2xx URL keeps working")
  const many = runWebhookStep(
    script,
    "https://hook.test/a\nhttps://hook.test/b",
    [200, 204]
  )
  assert.equal(many.status, 0, "a list of 2xx URLs succeeds")
  const redirect = runWebhookStep(script, "https://hook.test/a", [302])
  assert.notEqual(redirect.status, 0, "a 3xx is a failure")
  const second = runWebhookStep(
    script,
    "https://hook.test/a https://hook.test/b",
    [200, 500]
  )
  assert.notEqual(second.status, 0, "any non-2xx in the list fails the step")
  const down = runWebhookStep(script, "https://hook.test/a", ["fail"])
  assert.notEqual(down.status, 0, "a transport error fails the step")
}
