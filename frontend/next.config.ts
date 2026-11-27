import type { NextConfig } from "next";

/**
 * BACKEND_ORIGIN:
 *  - "http://localhost:8000" (default, local dev): /api/* and /storage/* are
 *    proxied to the FastAPI backend, keeping the same URL structure.
 *  - A path starting with "/" (e.g. "/api/index"): the backend runs as a
 *    Vercel Python function INSIDE this deployment (frontend/api/index.py).
 *    The destination is the function path itself; the original request path
 *    is preserved (proxy semantics), so FastAPI routes match untouched.
 *  - "https://host" (split deployment): proxied to a separate backend host.
 */
const BACKEND_ORIGIN = process.env.BACKEND_ORIGIN || "http://localhost:8000";
const RELATIVE = BACKEND_ORIGIN.startsWith("/");

/**
 * (#56) THE FIREBASE AUTH HELPER PROXY IS REMOVED with the whole auth
 * stack — no Google OAuth round-trips happen anymore, so /__/auth/* and
 * /__/firebase/* have nothing to forward.
 */

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  // THE WORKSPACE-ROOT PIN (the 2026-11-28 local-dev fix): the monorepo
  // root (/home/z/my-project) carries its own bun.lock + tailwind v4 for
  // the scaffold app — Turbopack inferred THAT as the workspace root and
  // resolved `tailwindcss` from the root node_modules, so every frontend
  // compile died with "install @tailwindcss/postcss" (the v4 plugin
  // message) while this project pins tailwind v3. BOTH knobs pin the
  // roots to THIS directory: turbopack.root owns the module resolution,
  // outputFileTracingRoot owns the output tracing — identical to how
  // Vercel builds it (the deployment's root directory IS frontend/).
  turbopack: { root: __dirname },
  outputFileTracingRoot: __dirname,
  async rewrites() {
    if (RELATIVE) {
      return [
        { source: "/api/:path*", destination: BACKEND_ORIGIN },
        { source: "/storage/:path*", destination: BACKEND_ORIGIN },
      ];
    }
    return [
      {
        source: "/api/:path*",
        destination: `${BACKEND_ORIGIN}/api/:path*`,
      },
      {
        source: "/storage/:path*",
        destination: `${BACKEND_ORIGIN}/storage/:path*`,
      },
    ];
  },
};

export default nextConfig;
