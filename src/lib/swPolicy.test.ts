import test from "node:test";
import assert from "node:assert/strict";
import { isDevCacheKeyToPurge, shouldRegisterServiceWorker } from "./swPolicy";

test("shouldRegisterServiceWorker only registers in production", () => {
  assert.equal(shouldRegisterServiceWorker("production"), true);
  assert.equal(shouldRegisterServiceWorker("development"), false);
  assert.equal(shouldRegisterServiceWorker("test"), false);
  assert.equal(shouldRegisterServiceWorker(undefined), false);
});

test("isDevCacheKeyToPurge targets stale shell and asset caches while preserving image caches", () => {
  assert.equal(isDevCacheKeyToPurge("sd-shell-v2"), true);
  assert.equal(isDevCacheKeyToPurge("sd-assets-v2"), true);
  assert.equal(isDevCacheKeyToPurge("sd-assets-v3"), true);
  assert.equal(isDevCacheKeyToPurge("sd-img-v2"), false);
  assert.equal(isDevCacheKeyToPurge("other-cache"), false);
});
