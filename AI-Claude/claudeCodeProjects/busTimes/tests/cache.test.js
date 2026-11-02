import { describe, it, expect, vi } from 'vitest';
import { createCache } from '../server/cache.js';

describe('cache', () => {
  it('calls the loader once for two concurrent gets of the same key', async () => {
    const cache = createCache();
    const loader = vi.fn(async () => 'v');
    const [a, b] = await Promise.all([cache.get('k', 1000, loader), cache.get('k', 1000, loader)]);
    expect(a).toBe('v');
    expect(b).toBe('v');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('reloads after the ttl expires', async () => {
    let t = 0;
    const cache = createCache({ now: () => t });
    const loader = vi.fn(async () => 'v');
    await cache.get('k', 1000, loader);
    t = 999;
    await cache.get('k', 1000, loader);
    expect(loader).toHaveBeenCalledTimes(1);
    t = 1001;
    await cache.get('k', 1000, loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('does not cache a rejected load', async () => {
    const cache = createCache();
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce('ok');
    await expect(cache.get('k', 1000, loader)).rejects.toThrow('boom');
    await expect(cache.get('k', 1000, loader)).resolves.toBe('ok');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('never holds more than maxEntries, evicting expired then oldest entries', async () => {
    let t = 0;
    const cache = createCache({ now: () => t, maxEntries: 3 });
    await cache.get('a', 100, async () => 1);
    t = 10; await cache.get('b', 1000, async () => 2);
    t = 20; await cache.get('c', 1000, async () => 3);
    t = 500; // a has expired
    await cache.get('d', 1000, async () => 4);
    expect(cache.size()).toBe(3);
    const loader = vi.fn(async () => 'new');
    await cache.get('a', 100, loader); // a was swept, so it reloads
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.size()).toBeLessThanOrEqual(3);
  });
});
