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
 * THE AUTH HELPER PROXY (#53) — Firebase's official Option 3 infrastructure,
 * shipped but NOT yet flipped: the redirect flows' fix for non-Firebase-
 * hosted apps. The sign-in helper iframe lives on the authDomain, and
 * browsers (Chrome M115+ since June 24 2024, Safari 16.1+, Firefox 109+)
 * partition/block its third-party storage — the redirect leg dies on
 * modern browsers. Proxying /__/auth/* to firebaseapp.com makes the helper
 * first-party the day authDomain becomes the app domain. THAT flip also
 * needs ONE manual step in Google Cloud Console (the Firebase-managed
 * Google OAuth client must authorize https://<app domain>/__/auth/handler
 * as a redirect URI — proven live: without it Google answers
 * redirect_uri_mismatch and login breaks everywhere). Until the owner adds
 * it, authDomain stays sonar-docs.firebaseapp.com (the OAuth-authorized
 * helper; popup flows work there — top-level popup windows keep their own
 * first-party storage) and this proxy rides along harmlessly.
 * The forwarding must be TRANSPARENT (proxy semantics, never a 302).
 */
const AUTH_HELPER_ORIGIN = "https://sonar-docs.firebaseapp.com";
const AUTH_PROXY = [
  { source: "/__/auth/:path*", destination: `${AUTH_HELPER_ORIGIN}/__/auth/:path*` },
  { source: "/__/firebase/:path*", destination: `${AUTH_HELPER_ORIGIN}/__/firebase/:path*` },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  async rewrites() {
    if (RELATIVE) {
      return [
        { source: "/api/:path*", destination: BACKEND_ORIGIN },
        { source: "/storage/:path*", destination: BACKEND_ORIGIN },
        ...AUTH_PROXY,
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
      ...AUTH_PROXY,
    ];
  },
};

export default nextConfig;
