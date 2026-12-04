/* QuillBytes — THE SHELL SERVICE WORKER (#89, SPEED_OFFLINE_PLAN S1).
 *
 * THE YOUTUBE LAW: with no internet, the app still OPENS and past chats
 * still open — every byte of chat truth lives on the device (chatStore +
 * docVault), so the worker's only job is to keep the BOWL reachable:
 *
 *   navigations          network-first (4s) → cached shell HTML → /offline.html
 *   /_next/static + icons cache-first (content-hashed, immutable)
 *   /storage/* images    cache-first, LRU-capped (saved photos reopen offline)
 *   /api/*               NEVER intercepted — an API answer is never faked
 *                        or served stale; the app's own error states stay
 *                        the only truth about the network.
 *
 * Shell staleness is safe BY CONSTRUCTION: the HTML is just the bowl, the
 * meal is local. First-ever visit needs the network once (same as any
 * YouTube download); after that, airplane mode opens the app.
 */
const SHELL = "sd-shell-v3";
const ASSETS = "sd-assets-v3";
const IMAGES = "sd-img-v3";
const IMG_MAX = 60;
// THE STALE-SHELL LAW (2026-12 UX fix, found live): a 4s fuse answered a
// slow server (cold serverless function, a dev recompile) with the CACHED
// shell — the teacher kept using the OLD app after every deploy and every
// fix "did not work". ONLINE the truth is worth waiting for: a 10s fuse
// still parachute-catches a dead wire, but never outruns a slow one.
// OFFLINE the cache answers instantly (the YouTube law stays).
const NAV_ONLINE_TIMEOUT = 10000;

function isNoStoreResponse(res) {
  const cc = (res && res.headers && res.headers.get("cache-control")) || "";
  return /no-store/i.test(cc);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const c = await caches.open(SHELL);
      await Promise.allSettled([
        c.add("/offline.html"),
        c.add("/manifest.webmanifest"),
        c.add("/icon.svg"),
      ]);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => ![SHELL, ASSETS, IMAGES].includes(k))
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("nav-timeout")), ms)
    ),
  ]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // THE HONESTY LAW: /api/* passes straight through, untouched.
  if (url.pathname.startsWith("/api/")) return;

  // Navigations: network-first, cache as the parachute. ONLINE: 10s fuse
  // (the stale-shell law — never outrun a slow-but-alive server). OFFLINE:
  // the cache answers instantly.
  if (req.mode === "navigate") {
    const online =
      typeof navigator === "undefined" || navigator.onLine !== false;
    const fuse = online ? NAV_ONLINE_TIMEOUT : 0;
    event.respondWith(
      (async () => {
        try {
          const res =
            fuse > 0
              ? await withTimeout(fetch(req), fuse)
              : await fetch(req);
          if (
            res &&
            res.ok &&
            !isNoStoreResponse(res) &&
            (res.headers.get("content-type") || "").includes("text/html") &&
            url.pathname === "/"
          ) {
            const c = await caches.open(SHELL);
            c.put("/", res.clone()).catch(() => {});
          }
          return res;
        } catch {
          const cached =
            (await caches.match(req)) ||
            (await caches.match("/")) ||
            (await caches.match("/offline.html"));
          return (
            cached ||
            new Response("Offline", {
              status: 503,
              headers: { "content-type": "text/plain" },
            })
          );
        }
      })()
    );
    return;
  }

  // Static build assets + the brand mark: network-first with offline cache fallback.
  // Prevents stale unhashed dev bundles from hydrating against fresh SSR HTML
  // while keeping production immutable HTTP cache hits fast and offline-capable.
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res && res.ok && !isNoStoreResponse(res)) {
            const c = await caches.open(ASSETS);
            c.put(req, res.clone()).catch(() => {});
          }
          return res;
        } catch (err) {
          const hit = await caches.match(req);
          if (hit) return hit;
          throw err;
        }
      })()
    );
    return;
  }

  // Saved photos / OCR previews: cache-first with an entry-count cap
  // (oldest evicted first) so a year of use cannot bloat the cache.
  if (url.pathname.startsWith("/storage/")) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) {
          const c = await caches.open(IMAGES);
          c.put(req, res.clone()).catch(() => {});
          const keys = await c.keys();
          if (keys.length > IMG_MAX) {
            for (const old of keys.slice(0, keys.length - IMG_MAX)) {
              c.delete(old).catch(() => {});
            }
          }
        }
        return res;
      })()
    );
    return;
  }
});
