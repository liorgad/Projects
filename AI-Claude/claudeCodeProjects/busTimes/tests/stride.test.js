import { describe, it, expect, vi } from 'vitest';
import { createStride } from '../server/sources/stride.js';
import { fetchJson } from '../server/sources/http.js';

const ok = (data) => ({ ok: true, status: 200, json: async () => data });

// Fake fetch: first handler whose key is contained in the URL wins.
function fakeFetch(handlers) {
  const calls = [];
  const fn = vi.fn(async (url) => {
    calls.push(url);
    for (const [key, data] of handlers) if (url.includes(key)) return ok(typeof data === 'function' ? data(url) : data);
    throw new Error('unexpected url ' + url);
  });
  fn.calls = calls;
  return fn;
}

describe('fetchJson', () => {
  it('throws an error tagged with its source on a non-2xx response', async () => {
    const f = async () => ({ ok: false, status: 500, json: async () => ({}) });
    await expect(fetchJson('http://x', { fetch: f, source: 'curlbus' })).rejects.toMatchObject({ source: 'curlbus' });
  });

  it('aborts after the timeout', async () => {
    const f = (url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))));
    await expect(fetchJson('http://x', { fetch: f, timeoutMs: 20, source: 'stride' })).rejects.toMatchObject({ source: 'stride' });
  });
});

describe('stride', () => {
  it('fetchAllStops pages until a short page', async () => {
    const full = Array.from({ length: 15000 }, (_, i) => ({ id: i, code: i, name: 'n', city: 'c', lat: 1, lon: 2, date: 'd' }));
    const rest = [{ id: 99999, code: 99999, name: 'last', city: 'c', lat: 1, lon: 2, date: 'd' }];
    const f = fakeFetch([['offset=15000', rest], ['offset=0', full]]);
    const stride = createStride({ fetch: f });
    const stops = await stride.fetchAllStops('2026-11-02');
    expect(stops).toHaveLength(15001);
    expect(f).toHaveBeenCalledTimes(2);
    expect(stops[15000]).toEqual({ id: 99999, code: 99999, name: 'last', city: 'c', lat: 1, lon: 2 });
  });

  it('searchRoutes parses from/to out of route_long_name', async () => {
    const f = fakeFetch([['gtfs_routes/list', [{
      id: 9847136, line_ref: 7020, route_short_name: '480', agency_name: 'אגד',
      route_long_name: 'ת.רכבת תל אביב - סבידור/רציפים B-תל אביב יפו<->ת. מרכזית ירושלים/הורדה-ירושלים-1#',
    }]]]);
    const routes = await createStride({ fetch: f }).searchRoutes('480', '2026-11-02');
    expect(routes).toEqual([{
      id: 9847136, lineRef: 7020, line: '480', agency: 'אגד',
      name: 'ת.רכבת תל אביב - סבידור/רציפים B-תל אביב יפו<->ת. מרכזית ירושלים/הורדה-ירושלים-1#',
      from: 'ת.רכבת תל אביב - סבידור/רציפים B', to: 'ת. מרכזית ירושלים/הורדה',
    }]);
    expect(f.calls[0]).toContain('route_short_name=480');
  });

  it('routeStops falls back to the next date when today has no ride stops', async () => {
    const f = fakeFetch([
      ['gtfs_route__date_from=2026-11-02', [{ id: 1 }]],
      ['gtfs_route__date_from=2026-11-01', [{ id: 2 }]],
      ['gtfs_ride_ids=1', []],
      ['gtfs_ride_ids=2', [
        { stop_sequence: 2, gtfs_stop__code: 20, gtfs_stop__name: 'B', gtfs_stop__lat: 2, gtfs_stop__lon: 2 },
        { stop_sequence: 1, gtfs_stop__code: 10, gtfs_stop__name: 'A', gtfs_stop__lat: 1, gtfs_stop__lon: 1 },
      ]],
    ]);
    const stops = await createStride({ fetch: f }).routeStops(7020, ['2026-11-02', '2026-11-01']);
    expect(stops).toEqual([
      { code: 10, name: 'A', lat: 1, lon: 1, seq: 1 },
      { code: 20, name: 'B', lat: 2, lon: 2, seq: 2 },
    ]);
  });

  it('routeStops returns [] when no date has data', async () => {
    const f = fakeFetch([['gtfs_rides/list', []]]);
    expect(await createStride({ fetch: f }).routeStops(7020, ['2026-11-02'])).toEqual([]);
  });

  it('scheduledArrivals reports available:false when Stride has nothing', async () => {
    const f = fakeFetch([['gtfs_ride_stops/list', []]]);
    const r = await createStride({ fetch: f }).scheduledArrivals(4237, '2026-11-02T18:00:00Z', '2026-11-02T19:00:00Z');
    expect(r).toEqual({ available: false, rows: [] });
  });

  it('scheduledArrivals maps rows and filters by stop code and window', async () => {
    const f = fakeFetch([['gtfs_ride_stops/list', [{
      arrival_time: '2026-11-02T18:30:00+00:00', gtfs_ride__journey_ref: '1400909_021126',
      gtfs_route__route_short_name: '480',
      gtfs_route__route_long_name: 'א-ב<->ירושלים-ירושלים-1#',
    }]]]);
    const r = await createStride({ fetch: f }).scheduledArrivals(4237, '2026-11-02T18:00:00Z', '2026-11-02T19:00:00Z');
    expect(r.available).toBe(true);
    expect(r.rows).toEqual([{ tripId: '1400909_021126', line: '480', destination: 'ירושלים', timeIso: '2026-11-02T18:30:00+00:00', source: 'scheduled' }]);
    expect(f.calls[0]).toContain('gtfs_stop__code=4237');
    expect(f.calls[0]).toContain('arrival_time_from=2026-11-02T18%3A00%3A00Z');
  });

  it('recentVehicles always sends recorded_at_time_to and keeps the newest row per vehicle', async () => {
    const f = fakeFetch([['siri_vehicle_locations/list', [
      { siri_ride__vehicle_ref: 'v1', siri_route__line_ref: 7020, lat: 1, lon: 2, recorded_at_time: '2026-11-02T18:29:00+00:00' },
      { siri_ride__vehicle_ref: 'v1', siri_route__line_ref: 7020, lat: 9, lon: 9, recorded_at_time: '2026-11-02T18:20:00+00:00' },
      { siri_ride__vehicle_ref: 'v2', siri_route__line_ref: 7022, lat: 3, lon: 4, recorded_at_time: '2026-11-02T18:28:00+00:00' },
    ]]]);
    const v = await createStride({ fetch: f }).recentVehicles({ lat: 32, lon: 34 }, new Date('2026-11-02T18:30:00Z'));
    expect(f.calls[0]).toContain('recorded_at_time_to=2026-11-02T18%3A30%3A00.000Z');
    expect(v).toEqual([
      { vehicleRef: 'v1', lineRef: 7020, lat: 1, lon: 2, seenIso: '2026-11-02T18:29:00+00:00' },
      { vehicleRef: 'v2', lineRef: 7022, lat: 3, lon: 4, seenIso: '2026-11-02T18:28:00+00:00' },
    ]);
  });
});
