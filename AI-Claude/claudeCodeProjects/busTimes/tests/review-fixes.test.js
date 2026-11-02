// Regression tests for the final whole-branch review findings.
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createStopsIndex } from '../server/stopsIndex.js';
import { createStride } from '../server/sources/stride.js';
import { createCache } from '../server/cache.js';
import { createApp } from '../server/app.js';
import { isSameTrip } from '../server/board.js';
import { loadSaved } from '../public/js/saved.js';

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });

describe('C1: stops with a missing city or duplicate codes', () => {
  const stops = [
    { id: 1, code: 100, name: 'הרצל', city: null, lat: 32, lon: 34 },
    { id: 2, code: 101, name: 'ביאליק', city: 'חיפה', lat: 32, lon: 34 },
    { id: 3, code: 101, name: 'כפילות', city: 'חיפה', lat: 33, lon: 35 },
  ];
  it('name search does not throw when an earlier stop has no city', () => {
    const idx = createStopsIndex(stops);
    expect(idx.search('ביאליק').map((s) => s.code)).toEqual([101]);
    expect(idx.search('הרצל').map((s) => s.code)).toEqual([100]);
  });
  it('keeps one stop per code (the first)', () => {
    const idx = createStopsIndex(stops);
    expect(idx.byCode(101).name).toBe('ביאליק');
    expect(idx.inBbox({ south: 0, west: 0, north: 90, east: 90 })).toHaveLength(2);
  });
  it('fetchAllStops normalises a null city to an empty string', async () => {
    const f = vi.fn(async () => ok([{ id: 1, code: 5, name: 'n', city: null, lat: 1, lon: 2 }]));
    const [s] = await createStride({ fetch: f }).fetchAllStops('2026-11-02');
    expect(s.city).toBe('');
  });
});

describe('I5: an empty schedule is not "unavailable"', () => {
  it('scheduledArrivals reports available:true with no rows when Stride answered', async () => {
    const f = vi.fn(async () => ok([]));
    const r = await createStride({ fetch: f }).scheduledArrivals(4237, '2026-11-02T18:00:00Z', '2026-11-02T19:00:00Z');
    expect(r).toEqual({ available: true, rows: [] });
  });
  it('the board reports scheduleAvailable:false only when Stride itself failed', async () => {
    const f = vi.fn(async (url) => {
      if (url.startsWith('https://curlbus.app/')) return ok({ visits: { 4237: [] }, stop_info: { name: { HE: 'x' }, location: { lat: 1, lon: 2 } } });
      return fail(500);
    });
    const app = createApp({ fetch: f, now: () => new Date('2026-11-02T18:00:00Z'), stops: [{ id: 1, code: 4237, name: 'x', city: 'y', lat: 1, lon: 2 }] });
    const r = await request(app).get('/api/stops/4237/board');
    expect(r.body.scheduleAvailable).toBe(false);
  });
});

describe('I4: failures are cached briefly', () => {
  it('cache keeps a rejected load for failTtlMs, then retries', async () => {
    let t = 0;
    const cache = createCache({ now: () => t });
    const loader = vi.fn(async () => { throw new Error('down'); });
    await expect(cache.get('k', 1000, loader, { failTtlMs: 30000 })).rejects.toThrow('down');
    t = 29000;
    await expect(cache.get('k', 1000, loader, { failTtlMs: 30000 })).rejects.toThrow('down');
    expect(loader).toHaveBeenCalledTimes(1);
    t = 31000;
    await expect(cache.get('k', 1000, loader, { failTtlMs: 30000 })).rejects.toThrow('down');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('with curlbus down, repeated board requests do not hit curlbus again', async () => {
    const f = vi.fn(async (url) => (url.startsWith('https://curlbus.app/') ? fail(500) : ok([])));
    const app = createApp({ fetch: f, now: () => new Date('2026-11-02T18:00:00Z'), stops: [{ id: 1, code: 4237, name: 'x', city: 'y', lat: 1, lon: 2 }] });
    await request(app).get('/api/stops/4237/board');
    await request(app).get('/api/stops/4237/board');
    expect(f.mock.calls.filter(([u]) => u.startsWith('https://curlbus.app/'))).toHaveLength(1);
  });
});

describe('M6: missing trip ids never match', () => {
  it('two undefined tripIds are not the same trip', () => {
    const live = { line: '5', etaIso: '2026-11-02T18:00:00+00:00' };
    const sched = { line: '9', timeIso: '2026-11-02T18:00:00+00:00' };
    expect(isSameTrip(live, sched)).toBe(false);
  });
});

describe('M2: saved entries with bad shapes are dropped', () => {
  const storage = (value) => ({ getItem: () => value, setItem() {} });
  it('keeps only well-formed entries', () => {
    const good = { id: 'a', name: 'נועה', stopCode: '4237', lat: 32, lon: 34, lines: ['2'] };
    const raw = JSON.stringify({ version: 1, stops: [null, 7, { name: 'x' }, { ...good, lat: null }, { ...good, lines: 'x' }, good] });
    expect(loadSaved(storage(raw)).stops).toEqual([good]);
  });
});
