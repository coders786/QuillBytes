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
const SHELL = "sd-shell-v1";
const ASSETS = "sd-assets-v1";
const IMAGES = "sd-img-v1";
const IMG_MAX = 60;
const NAV_TIMEOUT = 4000;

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

  // Navigations: network-first with a short fuse, cache as the parachute.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await withTimeout(fetch(req), NAV_TIMEOUT);
          if (
            res &&
            res.ok &&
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

  // Immutable build assets + the brand mark: cache-first.
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) {
          const c = await caches.open(ASSETS);
          c.put(req, res.clone()).catch(() => {});
        }
        return res;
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
