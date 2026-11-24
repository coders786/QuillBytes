"use client";

import { useEffect } from "react";

/**
 * ServiceWorkerHost — registers the QuillBytes shell service worker (#89,
 * SPEED_OFFLINE_PLAN S1). Renders nothing. Best-effort by law: a browser
 * without SW support (or a denied registration) changes nothing about the
 * app — the offline layer simply stays absent, the online app is untouched.
 */
export default function ServiceWorkerHost() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* best-effort — the online app never depends on the worker */
      });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
