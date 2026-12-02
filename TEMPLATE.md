# platform-template

Copier template for the platform: **only the kernel** of the NestJS API (no module at
all) + headless React/Vite front, agent harness, handbooks, CI and Docker. Platform
modules live outside the copier, as versioned entries in `catalog/`, and enter the product
via `pnpm platform module add` (see [`docs/dev/template.md`](docs/dev/template.md)). A fix
to a catalog entry without a matching advisory (`docs/advisories/ADV-*.md` or the
`Advisory: none — <reason>` trailer on the commit) is not accepted. This file and
`CLAUDE.md` exist only in the template repository (excluded in `copier.yml`), as does the
repository's public face — [`.github/README.md`](.github/README.md), `.github/assets/` and
`LICENSE`; the generated product gets its own `README.md` and `AGENTS.md`/`CLAUDE.md` and
decides its own license.

Generating a product: see the [README](.github/README.md). Publishing a version: the
`template-release` skill.

Supported dev platforms: macOS, Linux, WSL2 on Windows. Native Windows is not supported —
`scripts/sync-agent-skills.mjs` mirrors the agent skills via symlinks.

## Testing the template

```
copier copy --defaults --data project_name=Demo --data github_org=acme . /tmp/demo
cd /tmp/demo && pnpm check && pnpm test
```

`.jinja` files are rendered; all others are copied verbatim. Keep Jinja restricted to
docs and manifests — source code carries no placeholder (it uses config/env).
