"use client";

import { useEffect } from "react";
import { isDevCacheKeyToPurge, shouldRegisterServiceWorker } from "@/lib/swPolicy";

/**
 * ServiceWorkerHost — registers the QuillBytes shell service worker in
 * production builds (#89, SPEED_OFFLINE_PLAN S1). In development mode, Next.js
 * serves unhashed /_next/static chunks with Cache-Control: no-store, so any
 * previously registered worker or shell/asset cache is cleaned up to keep
 * SSR HTML and client chunks in lockstep.
 */
export default function ServiceWorkerHost() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    if (!shouldRegisterServiceWorker(process.env.NODE_ENV)) {
      if ("caches" in window) {
        caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys.filter(isDevCacheKeyToPurge).map((k) => caches.delete(k))
            )
          )
          .catch(() => {});
      }
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) =>
            Promise.all(regs.map((r) => r.unregister().catch(() => false)))
          )
          .catch(() => {});
      }
      return;
    }

    if (!("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {
          /* best-effort — the online app never depends on the worker */
        });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
