// In-memory TTL cache. Concurrent gets of one key share a single in-flight load,
// so many phones watching the same stop cost one upstream request.
// Bounded: keys come from request URLs, so an unbounded Map would let a caller
// grow server memory by asking for endless distinct stops or lines.
export function createCache({ now = Date.now, maxEntries = 2000 } = {}) {
  const entries = new Map(); // key -> { expires, promise }; Map keeps insertion order

  function makeRoom() {
    if (entries.size <= maxEntries) return;
    const t = now();
    for (const [k, e] of entries) if (e.expires <= t) entries.delete(k);
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value); // oldest first
  }

  function get(key, ttlMs, loader) {
    const hit = entries.get(key);
    if (hit && hit.expires > now()) return hit.promise;

    const promise = Promise.resolve().then(loader);
    entries.delete(key); // re-insert so this key counts as the newest
    entries.set(key, { expires: now() + ttlMs, promise });
    makeRoom();
    promise.catch(() => {
      if (entries.get(key)?.promise === promise) entries.delete(key);
    });
    return promise;
  }

  return { get, size: () => entries.size };
}
