import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  headers: () =>
    Promise.resolve([
      {
        // env.js é escrito no start do container: nunca cacheado.
        source: "/env.js",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ]),
}

export default nextConfig
