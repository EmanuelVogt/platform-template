const MESSAGE = "frontend-architecture handbook, Golden Rules 4 and 13"

export function apiClientBoundary(sourceFiles) {
  return [
    {
      files: sourceFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "@platform/api-client",
                message: `${MESSAGE}: import by symbol (/client, /zod/*, /models/*)`,
              },
            ],
            patterns: [
              {
                group: ["@platform/api-client/hooks/*"],
                message: `${MESSAGE}: hooks only in src/entities/<resource>/api/ (or react/ for a catalog entry)`,
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/entities/*/{api,react}/**", "**/*.{test,spec}.{ts,tsx}"],
      rules: { "no-restricted-imports": "off" },
    },
  ]
}
