import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';

const NOW = new Date('2026-11-02T18:00:00Z');
const stops = [
  { id: 1, code: 4237, name: 'דורי', city: 'רמת גן', lat: 32.085, lon: 34.799 },
  { id: 2, code: 4238, name: 'ביאליק', city: 'רמת גן', lat: 32.09, lon: 34.81 },
];

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });

const curlbusBody = (code) => ({
  visits: {
    [code]: [{
      trip_id: 'T1_021126', line_name: '480', eta: '2026-11-02 20:10:00+02:00', timestamp: '2026-11-02 19:59:40+02:00',
      vehicle_ref: 'v1', location: { lat: '32.1', lon: '34.1' },
      static_info: { route: { destination: { name: { HE: 'ירושלים' } } }, agency: { name: { HE: 'אגד' } } },
    }],
  },
  stop_info: { name: { HE: 'דורי' }, location: { lat: 32.085, lon: 34.799 } },
});

const strideRows = [{
  arrival_time: '2026-11-02T18:40:00+00:00', gtfs_ride__journey_ref: 'S2_021126',
  gtfs_route__route_short_name: '5', gtfs_route__route_long_name: 'א-ב<->תל אביב-תל אביב-1#',
}];

function makeApp({ curlbus = 'ok', password, rows = strideRows } = {}) {
  const fetch = vi.fn(async (url) => {
    if (url.startsWith('https://curlbus.app/')) {
      if (curlbus === 'down') return fail(500);
      return ok(curlbusBody(url.split('/').pop()));
    }
    if (url.includes('gtfs_ride_stops/list')) return ok(rows);
    if (url.includes('siri_vehicle_locations/list')) {
      return ok([{ siri_ride__vehicle_ref: 'z', siri_route__line_ref: 7020, lat: 32.0, lon: 34.7, recorded_at_time: '2026-11-02T17:54:00+00:00' }]);
    }
    if (url.includes('gtfs_routes/list')) return ok([{ id: 1, line_ref: 7020, route_short_name: '480', agency_name: 'אגד', route_long_name: 'א-ב<->ג-ד-1#' }]);
    return fail(404);
  });
  return { app: createApp({ fetch, now: () => NOW, stops, password }), fetch };
}

describe('GET /api/stops', () => {
  it('returns stops inside the bbox', async () => {
    const { app } = makeApp();
    const r = await request(app).get('/api/stops?bbox=32.0,34.7,32.2,34.9');
    expect(r.status).toBe(200);
    expect(r.body.stops.map((s) => s.code)).toEqual([4237, 4238]);
  });
  it('rejects a malformed bbox with 400', async () => {
    const { app } = makeApp();
    expect((await request(app).get('/api/stops?bbox=abc')).status).toBe(400);
    expect((await request(app).get('/api/stops')).status).toBe(400);
  });
});

describe('GET /api/stops/search', () => {
  it('finds a stop by code prefix', async () => {
    const { app } = makeApp();
    const r = await request(app).get('/api/stops/search?q=4237');
    expect(r.body.stops.map((s) => s.code)).toEqual([4237]);
  });
});

describe('GET /api/routes', () => {
  it('searches routes by line number', async () => {
    const { app } = makeApp();
    const r = await request(app).get('/api/routes?line=480');
    expect(r.status).toBe(200);
    expect(r.body.routes[0]).toMatchObject({ lineRef: 7020, line: '480' });
  });
  it('rejects a non-numeric or oversized lineRef with 400', async () => {
    const { app } = makeApp();
    for (const bad of ['abc', '-1', '1234567890123']) {
      expect((await request(app).get('/api/routes/' + bad + '/stops')).status).toBe(400);
    }
  });
  it('rejects a missing line with 400', async () => {
    const { app } = makeApp();
    expect((await request(app).get('/api/routes')).status).toBe(400);
  });
});

describe('GET /api/stops/:code/board', () => {
  it('merges live and scheduled rows', async () => {
    const { app } = makeApp();
    const r = await request(app).get('/api/stops/4237/board');
    expect(r.status).toBe(200);
    expect(r.body.liveAvailable).toBe(true);
    expect(r.body.live[0]).toMatchObject({ line: '480', minutes: 10, source: 'live' });
    expect(r.body.scheduled[0]).toMatchObject({ line: '5', minutes: 40, source: 'scheduled' });
    expect(r.body.stop.name).toBe('דורי');
  });

  it('serves one curlbus request for many board requests inside the cache window', async () => {
    const { app, fetch } = makeApp();
    await Promise.all([request(app).get('/api/stops/4237/board'), request(app).get('/api/stops/4237/board')]);
    const curlCalls = fetch.mock.calls.filter(([u]) => u.startsWith('https://curlbus.app/'));
    expect(curlCalls).toHaveLength(1);
  });

  it('when curlbus is down: 200, liveAvailable false, scheduled rows and fallback vehicles', async () => {
    const { app } = makeApp({ curlbus: 'down' });
    const r = await request(app).get('/api/stops/4237/board');
    expect(r.status).toBe(200);
    expect(r.body.liveAvailable).toBe(false);
    expect(r.body.live).toEqual([]);
    expect(r.body.scheduled).toHaveLength(1);
    expect(r.body.vehicles[0].vehicleRef).toBe('z');
  });

  it('when curlbus has no buses: 200 with an empty live list, not an error', async () => {
    const fetch = vi.fn(async (url) => (url.startsWith('https://curlbus.app/')
      ? ok({ visits: { 4237: [] }, stop_info: { name: { HE: 'דורי' }, location: { lat: 32, lon: 34 } } })
      : ok([])));
    const app = createApp({ fetch, now: () => NOW, stops });
    const r = await request(app).get('/api/stops/4237/board');
    expect(r.status).toBe(200);
    expect(r.body.liveAvailable).toBe(true);
    expect(r.body.live).toEqual([]);
    expect(r.body.scheduleAvailable).toBe(true); // Stride answered with no trips: not "unavailable"
    expect(r.body.scheduled).toEqual([]);
  });

  it('unknown stop code that curlbus also rejects → 404 stop_not_found', async () => {
    const { app } = makeApp({ curlbus: 'down' });
    const r = await request(app).get('/api/stops/21022/board');
    expect(r.status).toBe(404);
    expect(r.body.error).toBe('stop_not_found');
  });
});

describe('auth', () => {
  it('without a password configured the site is open', async () => {
    const { app } = makeApp();
    expect((await request(app).get('/api/stops/search?q=4')).status).toBe(200);
  });
  it('with a password: 401 without credentials, 200 with the right one', async () => {
    const { app } = makeApp({ password: 'sesame' });
    const denied = await request(app).get('/api/stops/search?q=4');
    expect(denied.status).toBe(401);
    expect(denied.headers['www-authenticate']).toMatch(/^Basic/);
    const wrong = await request(app).get('/api/stops/search?q=4').auth('any', 'nope');
    expect(wrong.status).toBe(401);
    const good = await request(app).get('/api/stops/search?q=4').auth('any', 'sesame');
    expect(good.status).toBe(200);
  });
});
