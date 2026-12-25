import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"
import { assertEveryWebhookMustAnswer2xx } from "./lib/webhook-step.mjs"

const ROOT_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const WORKFLOWS_DIR = path.join(ROOT_DIR, ".github/workflows")
const source = readFileSync(path.join(WORKFLOWS_DIR, "ci.yml"), "utf8")
const workflow = parseYaml(source)
const { light, images, "deploy-staging": deployStaging } = workflow.jobs

const buildSteps = images.steps.filter((step) =>
  step.uses?.startsWith("docker/build-push-action@")
)
const buildFor = (file) => buildSteps.find((step) => step.with.file === file)
const tagsOf = (step) => step.with.tags.trim().split("\n")

test("light gate runs on PR and push, for the product and the template alike", () => {
  assert.deepEqual(workflow.on.push.branches, ["main", "develop"])
  assert.deepEqual(workflow.on.push["paths-ignore"], ["CHANGELOG.md"])
  assert.ok("pull_request" in workflow.on)
  assert.equal(workflow.jobs.suite, undefined)
  assert.equal(light.uses, undefined)
  assert.ok(
    light.steps.some((step) => step.run === "pnpm turbo lint typecheck")
  )
})

test("images: develop pushes only, product only, after the light gate and the database job", () => {
  assert.deepEqual(images.needs, ["detect", "light", "database"])
  assert.match(images.if, /github\.event_name == 'push'/)
  assert.match(images.if, /github\.ref == 'refs\/heads\/develop'/)
  assert.match(images.if, /needs\.detect\.outputs\.template != 'true'/)
})

test("images: packages write lives on this job only", () => {
  assert.deepEqual(workflow.permissions, { contents: "read" })
  assert.equal(images.permissions.packages, "write")
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (name !== "images") assert.equal(job.permissions, undefined, name)
  }
})

test("images: buildx + GHCR login before both builds", () => {
  const uses = images.steps.map((step) => step.uses ?? "")
  const index = (prefix) => uses.findIndex((ref) => ref.startsWith(prefix))
  assert.ok(index("docker/setup-buildx-action@") >= 0)
  assert.ok(index("docker/login-action@") >= 0)
  assert.ok(index("docker/login-action@") < index("docker/build-push-action@"))
  const login = images.steps[index("docker/login-action@")]
  assert.equal(login.with.registry, "ghcr.io")
})

test("images: api build passes GIT_SHA and tags sha-<commit> + staging under the lowercased repo", () => {
  const api = buildFor("apps/api/Dockerfile")
  assert.equal(api.with.context, ".")
  assert.equal(api.with["build-args"], "GIT_SHA=${{ github.sha }}")
  assert.deepEqual(tagsOf(api), [
    "ghcr.io/${{ steps.names.outputs.repo }}-api:sha-${{ github.sha }}",
    "ghcr.io/${{ steps.names.outputs.repo }}-api:staging",
  ])
  const names = images.steps.find((step) => step.id === "names")
  assert.match(names.run, /repo=\$\{GITHUB_REPOSITORY,,\}/)
})

test("images: web build tags the same way and maps name/locale to both stacks only when set", () => {
  const web = buildFor("apps/web/Dockerfile")
  assert.deepEqual(tagsOf(web), [
    "ghcr.io/${{ steps.names.outputs.repo }}-web:sha-${{ github.sha }}",
    "ghcr.io/${{ steps.names.outputs.repo }}-web:staging",
  ])
  assert.equal(web.with["build-args"], "${{ steps.names.outputs.web_args }}")
  const names = images.steps.find((step) => step.id === "names")
  assert.equal(names.env.APP_NAME, "${{ vars.APP_NAME }}")
  assert.equal(names.env.APP_LOCALE, "${{ vars.APP_LOCALE }}")
  assert.match(names.run, /if \[ -n "\$APP_NAME" \]/)
  assert.match(names.run, /if \[ -n "\$APP_LOCALE" \]/)
  for (const arg of [
    "VITE_APP_NAME=$APP_NAME",
    "NEXT_PUBLIC_APP_NAME=$APP_NAME",
    "VITE_LOCALE=$APP_LOCALE",
    "NEXT_PUBLIC_LOCALE=$APP_LOCALE",
  ]) {
    assert.ok(names.run.includes(arg), arg)
  }
})

test("images: platforms default to linux/amd64 and layers are cached in gha", () => {
  for (const step of buildSteps) {
    assert.equal(
      step.with.platforms,
      "${{ vars.IMAGE_PLATFORMS || 'linux/amd64' }}"
    )
    assert.equal(step.with.push, true)
    assert.match(step.with["cache-from"], /^type=gha/)
    assert.match(step.with["cache-to"], /^type=gha/)
  }
  assert.equal(buildSteps.length, 2)
})

test("deploy-staging: after images, webhook via env and skipped when absent", () => {
  assert.equal(deployStaging.needs, "images")
  const deploy = deployStaging.steps.find((step) =>
    step.run?.includes("-X POST")
  )
  assert.equal(
    deploy.env.DEPLOY_WEBHOOK,
    "${{ secrets.STAGING_DEPLOY_WEBHOOK }}"
  )
  assert.match(deploy.run, /-z "\$DEPLOY_WEBHOOK"/)
  assert.match(deploy.run, /::notice::/)
  assertEveryWebhookMustAnswer2xx(deploy.run)
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      assert.ok(!/secrets\./.test(step.if ?? ""), "secrets never reach `if:`")
    }
  }
})

test("deploy-staging: polls STAGING_HEALTH_URL for version == sha, bounded, skipped when unset", () => {
  const health = deployStaging.steps.find((step) => step.env?.HEALTH_URL)
  assert.equal(health.env.HEALTH_URL, "${{ vars.STAGING_HEALTH_URL }}")
  assert.match(health.run, /-z "\$HEALTH_URL"/)
  assert.match(health.run, /\.version/)
  assert.match(health.run, /= "\$GITHUB_SHA"/)
  assert.match(health.run, /seq 1 30/)
  assert.match(health.run, /exit 1/)
})

test("no workflow is a Jinja template and every `{{` is a `${{`", () => {
  const files = readdirSync(WORKFLOWS_DIR)
  assert.ok(files.length > 0)
  assert.deepEqual(
    files.filter((file) => file.endsWith(".jinja")),
    []
  )
  for (const file of files) {
    const text = readFileSync(path.join(WORKFLOWS_DIR, file), "utf8")
    const bare = [...text.matchAll(/(.?)\{\{/g)].filter((m) => m[1] !== "$")
    assert.deepEqual(bare, [], `${file} has a bare {{`)
  }
})

test("new actions are pinned by 40-char SHA with a version comment", () => {
  const uses = [...source.matchAll(/^\s*-?\s*uses:\s*(\S+)(.*)$/gm)].filter(
    (match) => !match[1].startsWith("./")
  )
  for (const [, ref, rest] of uses) {
    assert.match(ref, /@[0-9a-f]{40}$/, ref)
    assert.match(rest, /#\s*v\d/, ref)
  }
})
