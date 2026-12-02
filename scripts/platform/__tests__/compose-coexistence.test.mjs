import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(TESTS_DIR, "..", "..", "..")

const compose = readFileSync(path.join(REPO_ROOT, "docker-compose.yml"), "utf8")

test("docker-compose.yml pins no container_name, so two products' stacks coexist", () => {
  assert.doesNotMatch(compose, /^\s*container_name:/m)
})

test("every host port in docker-compose.yml is overridable from the root .env", () => {
  const mappings = [...compose.matchAll(/^\s+- "([^"]+:\d+)"$/gm)].map(
    ([, mapping]) => mapping
  )
  assert.deepEqual(mappings, [
    "127.0.0.1:${POSTGRES_HOST_PORT:-5432}:5432",
    "127.0.0.1:${REDIS_HOST_PORT:-6379}:6379",
    "127.0.0.1:${API_HOST_PORT:-3000}:3000",
  ])
})
