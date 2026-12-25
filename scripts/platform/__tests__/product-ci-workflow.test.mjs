import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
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

test("images: develop pushes only, product only, one leg per image, side by side with the gate", () => {
  assert.equal(images.needs, "detect")
  assert.deepEqual(images.strategy.matrix, { service: ["api", "web"] })
  assert.match(images.if, /github\.event_name == 'push'/)
  assert.match(images.if, /github\.ref == 'refs\/heads\/develop'/)
  assert.match(images.if, /needs\.detect\.outputs\.template != 'true'/)
})

test("packages write lives on images and deploy-staging only", () => {
  assert.deepEqual(workflow.permissions, { contents: "read" })
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (name === "images" || name === "deploy-staging")
      assert.equal(job.permissions.packages, "write", name)
    else assert.equal(job.permissions, undefined, name)
  }
})

test("images: buildx + GHCR login before the build", () => {
  const uses = images.steps.map((step) => step.uses ?? "")
  const index = (prefix) => uses.findIndex((ref) => ref.startsWith(prefix))
  assert.ok(index("docker/setup-buildx-action@") >= 0)
  assert.ok(index("docker/login-action@") >= 0)
  assert.ok(index("docker/login-action@") < index("docker/build-push-action@"))
  const login = images.steps[index("docker/login-action@")]
  assert.equal(login.with.registry, "ghcr.io")
})

test("images: each leg builds its own Dockerfile and publishes sha-<commit> only, never :staging", () => {
  assert.equal(buildSteps.length, 1)
  const [build] = buildSteps
  assert.equal(build.with.context, ".")
  assert.equal(build.with.file, "apps/${{ matrix.service }}/Dockerfile")
  assert.equal(
    build.with.tags,
    "ghcr.io/${{ steps.names.outputs.repo }}-${{ matrix.service }}:sha-${{ github.sha }}"
  )
  assert.equal(
    build.with["build-args"],
    "${{ steps.names.outputs.build_args }}"
  )
})

const buildArgsFor = (env) => {
  const names = images.steps.find((step) => step.id === "names")
  // O bash 3.2 do macOS não conhece `${x,,}`; o do runner, sim.
  assert.ok(names.run.includes("repo=${GITHUB_REPOSITORY,,}"))
  const script = names.run.replace("${GITHUB_REPOSITORY,,}", "acme/shop")
  const dir = mkdtempSync(path.join(tmpdir(), "ci-names-"))
  const output = path.join(dir, "output")
  try {
    execFileSync("bash", ["-eo", "pipefail", "-c", script], {
      env: {
        PATH: process.env.PATH,
        GITHUB_SHA: "abc123",
        GITHUB_OUTPUT: output,
        APP_NAME: "",
        APP_LOCALE: "",
        ...env,
      },
    })
    const text = readFileSync(output, "utf8")
    return /build_args<<EOF\n([\s\S]*?)EOF/
      .exec(text)[1]
      .split("\n")
      .slice(0, -1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("images: the api gets GIT_SHA and nothing else; the web gets name/locale for both stacks only when set", () => {
  const names = images.steps.find((step) => step.id === "names")
  assert.equal(names.env.SERVICE, "${{ matrix.service }}")
  assert.equal(names.env.APP_NAME, "${{ vars.APP_NAME }}")
  assert.equal(names.env.APP_LOCALE, "${{ vars.APP_LOCALE }}")
  assert.deepEqual(buildArgsFor({ SERVICE: "api", APP_NAME: "Shop" }), [
    "GIT_SHA=abc123",
  ])
  assert.deepEqual(buildArgsFor({ SERVICE: "web" }), [])
  assert.deepEqual(
    buildArgsFor({ SERVICE: "web", APP_NAME: "My Shop", APP_LOCALE: "pt-BR" }),
    [
      "VITE_APP_NAME=My Shop",
      "NEXT_PUBLIC_APP_NAME=My Shop",
      "VITE_LOCALE=pt-BR",
      "NEXT_PUBLIC_LOCALE=pt-BR",
    ]
  )
})

test("images: platforms default to linux/amd64 and each leg has its own gha layer cache", () => {
  const [build] = buildSteps
  assert.equal(
    build.with.platforms,
    "${{ vars.IMAGE_PLATFORMS || 'linux/amd64' }}"
  )
  assert.equal(build.with.push, true)
  for (const key of ["cache-from", "cache-to"]) {
    assert.match(build.with[key], /^type=gha/)
    assert.match(build.with[key], /scope=\$\{\{ matrix\.service \}\}$/)
  }
})

test("deploy-staging: moves :staging to this commit's images before it calls the webhook", () => {
  const index = (pattern) =>
    deployStaging.steps.findIndex((step) => pattern.test(step.run ?? ""))
  const retag = index(/imagetools create/)
  assert.ok(retag >= 0)
  assert.ok(retag < index(/-X POST/))
  const { run } = deployStaging.steps[retag]
  assert.match(run, /for service in api web/)
  assert.match(run, /-\$\{service\}:staging"/)
  assert.match(run, /-\$\{service\}:sha-\$\{GITHUB_SHA\}"/)
})

test("deploy-staging: after the gate and the images, webhook via env and skipped when absent", () => {
  assert.deepEqual(deployStaging.needs, [
    "detect",
    "light",
    "database",
    "images",
  ])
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
