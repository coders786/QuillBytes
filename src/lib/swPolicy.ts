export function shouldRegisterServiceWorker(nodeEnv: string | undefined): boolean {
  return nodeEnv === "production";
}

export function isDevCacheKeyToPurge(key: string): boolean {
  return /^sd-(shell|assets)-/i.test(key);
}
