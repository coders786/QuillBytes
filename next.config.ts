import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* Ship the SQLite database inside serverless bundles so API routes
     can open it at runtime (schema-relative file: URL). */
  outputFileTracingIncludes: {
    "/api/**/*": ["./db/custom.db"],
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
