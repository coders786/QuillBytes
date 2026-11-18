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
 * THE SAME-ORIGIN AUTH HELPER (#53 — Firebase's official Option 3, the
 * fix their redirect-best-practices doc mandates for apps NOT hosted on
 * Firebase Hosting): the SDK's sign-in helper iframe lives on the auth
 * domain, and browsers (Chrome M115+ since June 24 2024, Safari 16.1+,
 * Firefox 109+) partition/block its third-party storage — the redirect
 * sign-in silently died on every modern browser. Proxying /__/auth/*
 * (and /__/firebase/init.json) to firebaseapp.com makes the helper
 * FIRST-PARTY on the app domain; NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN is the
 * app domain, so popup AND redirect flows run everywhere.
 * The forwarding must be TRANSPARENT (proxy semantics, never a 302) —
 * Next.js external rewrites do exactly that on Vercel.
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
