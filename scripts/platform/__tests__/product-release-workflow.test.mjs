import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"
import { assertEveryWebhookMustAnswer2xx } from "./lib/webhook-step.mjs"

const WORKFLOW_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.github/workflows/release.yml"
)
const source = readFileSync(WORKFLOW_PATH, "utf8")
const workflow = parseYaml(source)
const { preflight, suite, publish } = workflow.jobs

const runOf = (job, needle) =>
  job.steps.find((step) => step.run?.includes(needle))?.run ?? ""
const stepNamed = (job, name) => job.steps.find((step) => step.name === name)

test("triggers: push to production and a dispatch with the bump choice", () => {
  assert.deepEqual(workflow.on.push.branches, ["production"])
  assert.equal(workflow.on.push.tags, undefined)
  const bump = workflow.on.workflow_dispatch.inputs.bump
  assert.equal(bump.type, "choice")
  assert.deepEqual(bump.options, ["auto", "patch", "minor", "major"])
  assert.equal(bump.default, "auto")
})

test("concurrency: one release at a time, never cancelled", () => {
  assert.equal(workflow.concurrency.group, "release")
  assert.equal(workflow.concurrency["cancel-in-progress"], false)
})

test("preflight is inert in the template: catalog/ present deactivates every later job", () => {
  assert.match(runOf(preflight, "-d catalog"), /active=false/)
  assert.match(runOf(preflight, "-d catalog"), /active=true/)
  for (const job of [suite, publish]) {
    assert.equal(job.if, "needs.preflight.outputs.active == 'true'")
  }
})

test("preflight fails unless HEAD is an ancestor of origin/develop", () => {
  const run = runOf(preflight, "merge-base")
  assert.match(run, /merge-base --is-ancestor HEAD origin\/develop/)
  assert.match(run, /exit 1/)
})

test("version: the tag already on HEAD wins, else git-cliff bumps with the dispatch input", () => {
  const step = preflight.steps.find((entry) => entry.id === "version")
  assert.match(step.run, /git tag --points-at HEAD --list 'v\*'/)
  assert.match(step.run, /git-cliff --bumped-version --bump "\$BUMP"/)
  assert.equal(step.env.BUMP, "${{ inputs.bump || 'auto' }}")
  assert.ok(
    step.run.indexOf("--points-at") < step.run.indexOf("--bumped-version"),
    "the existing tag is looked up before a bump is computed"
  )
})

test("image commit ignores the CHANGELOG.md commit pushed with GITHUB_TOKEN", () => {
  const step = preflight.steps.find((entry) => entry.id === "version")
  assert.ok(
    step.run.includes(
      "git log -1 --first-parent --format=%H HEAD -- . ':(exclude)CHANGELOG.md'"
    )
  )
})

test("needs chain: preflight -> full-suite.yml -> publish", () => {
  assert.equal(suite.needs, "preflight")
  assert.equal(suite.uses, "./.github/workflows/full-suite.yml")
  assert.deepEqual(publish.needs, ["preflight", "suite"])
})

test("publish waits (bounded) for both sha images before tagging", () => {
  const wait = runOf(publish, "imagetools inspect")
  assert.match(wait, /for service in api web/)
  assert.match(wait, /seq 1 60/)
  assert.match(wait, /sha-\$\{IMAGE_SHA\}/)
  const names = publish.steps.map((step) => step.name)
  assert.ok(
    names.indexOf("Wait for the images built from the release commit") <
      names.indexOf("Tag")
  )
})

test("GHCR image names are lowercased wherever the publish builds them", () => {
  for (const name of [
    "Wait for the images built from the release commit",
    "Retag the images from the same digest",
  ]) {
    const run = stepNamed(publish, name).run
    assert.match(run, /repo="\$\{GITHUB_REPOSITORY,,\}"/, name)
    assert.ok(!run.includes("${GITHUB_REPOSITORY}"), name)
    assert.match(run, /ghcr\.io\/\$\{repo\}-/, name)
  }
})

test("tag is pushed only when absent", () => {
  const run = stepNamed(publish, "Tag").run
  assert.match(run, /rev-parse -q --verify "refs\/tags\/\$\{VERSION\}"/)
  assert.match(run, /git tag -a "\$VERSION"/)
  assert.match(run, /git push origin "refs\/tags\/\$\{VERSION\}"/)
})

test("images are retagged from the sha digest with imagetools, not rebuilt", () => {
  const run = stepNamed(publish, "Retag the images from the same digest").run
  assert.match(run, /docker buildx imagetools create/)
  assert.match(run, /-\$\{service\}:\$\{VERSION\}/)
  assert.match(run, /-\$\{service\}:production/)
  assert.match(run, /-\$\{service\}:sha-\$\{IMAGE_SHA\}/)
  assert.ok(!source.includes("build-push-action"))
})

test("webhook and health check are skipped with a notice when absent, secrets only via env", () => {
  const deploy = stepNamed(publish, "Redeploy production")
  assert.equal(
    deploy.env.DEPLOY_WEBHOOK,
    "${{ secrets.PRODUCTION_DEPLOY_WEBHOOK }}"
  )
  assert.match(deploy.run, /-z "\$DEPLOY_WEBHOOK"/)
  assert.match(deploy.run, /::notice::/)
  assertEveryWebhookMustAnswer2xx(deploy.run)
  const health = stepNamed(
    publish,
    "Wait for production to report the release commit"
  )
  assert.equal(health.env.HEALTH_URL, "${{ vars.PRODUCTION_HEALTH_URL }}")
  assert.match(health.run, /-z "\$HEALTH_URL"/)
  assert.match(health.run, /\.version/)
  assert.match(health.run, /= "\$IMAGE_SHA"/)
  assert.match(health.run, /exit 1/)
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      assert.ok(!/secrets\./.test(step.if ?? ""), "secrets never reach `if:`")
    }
  }
})

test("GitHub Release is created once, from git-cliff notes", () => {
  const run = stepNamed(publish, "GitHub Release").run
  assert.match(run, /gh release view "\$VERSION"/)
  assert.match(run, /git-cliff --latest/)
  assert.match(run, /gh release create "\$VERSION" --verify-tag/)
})

test("CHANGELOG.md is regenerated and committed to develop, skipped when unchanged, with rebase retry", () => {
  const run = stepNamed(publish, "Commit CHANGELOG.md to develop").run
  assert.match(run, /checkout -B develop origin\/develop/)
  assert.match(run, /git-cliff --tag "\$VERSION" --output CHANGELOG\.md/)
  assert.match(run, /git diff --quiet -- CHANGELOG\.md/)
  assert.match(run, /commit -m "chore\(release\): \$\{VERSION\}"/)
  assert.match(run, /git push origin develop/)
  assert.match(run, /git pull --rebase origin develop/)
})

test("permissions: read-only by default, write scopes only on publish", () => {
  assert.deepEqual(workflow.permissions, { contents: "read" })
  assert.deepEqual(publish.permissions, {
    contents: "write",
    packages: "write",
  })
  assert.equal(preflight.permissions, undefined)
  assert.equal(suite.permissions, undefined)
})

test("every action is pinned by a 40-char SHA with a version comment", () => {
  const uses = [...source.matchAll(/^\s*-?\s*uses:\s*(\S+)(.*)$/gm)].filter(
    (match) => !match[1].startsWith("./")
  )
  assert.ok(uses.length > 0)
  for (const [, ref, rest] of uses) {
    assert.match(ref, /@[0-9a-f]{40}$/, `${ref} must be pinned by SHA`)
    assert.match(rest, /#\s*v\d/, `${ref} needs a # vX comment`)
  }
})
