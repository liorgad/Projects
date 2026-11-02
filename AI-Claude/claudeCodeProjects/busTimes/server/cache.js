// In-memory TTL cache. Concurrent gets of one key share a single in-flight load,
// so many phones watching the same stop cost one upstream request.
export function createCache({ now = Date.now } = {}) {
  const entries = new Map(); // key -> { expires, promise }

  function get(key, ttlMs, loader) {
    const hit = entries.get(key);
    if (hit && hit.expires > now()) return hit.promise;

    const promise = Promise.resolve().then(loader);
    entries.set(key, { expires: now() + ttlMs, promise });
    promise.catch(() => {
      if (entries.get(key)?.promise === promise) entries.delete(key);
    });
    return promise;
  }

  return { get };
}
