import express from 'express';
import { fileURLToPath } from 'node:url';
import { createCache } from './cache.js';
import { createStopsIndex } from './stopsIndex.js';
import { createStride } from './sources/stride.js';
import { fetchStopVisits } from './sources/curlbus.js';
import { buildBoard } from './board.js';
import { basicAuth } from './auth.js';

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const LIVE_TTL = 15 * SECOND;
const FAIL_TTL = 30 * SECOND; // a failing upstream is not retried more often than this
const SCHEDULE_TTL = 60 * SECOND;
const SCHEDULE_WINDOW_MS = HOUR;
const dayOffset = (now, days) => new Date(now.getTime() - days * 24 * HOUR).toISOString().slice(0, 10);

export function createApp({ fetch = globalThis.fetch, now = () => new Date(), stops = [], password } = {}) {
  const app = express();
  const cache = createCache({ now: () => now().getTime() });
  const stride = createStride({ fetch });
  let index = createStopsIndex(stops);
  app.setStops = (next) => { index = createStopsIndex(next); };

  app.use(basicAuth(password));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  app.get('/api/stops', (req, res) => {
    const parts = String(req.query.bbox ?? '').split(',').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return res.status(400).json({ error: 'bad_bbox' });
    const [south, west, north, east] = parts;
    res.json({ stops: index.inBbox({ south, west, north, east }) });
  });

  app.get('/api/stops/search', (req, res) => {
    res.json({ stops: index.search(req.query.q) });
  });

  app.get('/api/routes', async (req, res) => {
    const line = String(req.query.line ?? '').trim();
    if (!/^[\p{L}\p{N}]{1,6}$/u.test(line)) return res.status(400).json({ error: 'bad_line' });
    try {
      const date = dayOffset(now(), 0);
      const routes = await cache.get(`routes:${line}:${date}`, HOUR, () => stride.searchRoutes(line, date));
      res.json({ routes });
    } catch (err) {
      res.status(502).json({ error: 'upstream_failed', source: err.source ?? 'stride' });
    }
  });

  app.get('/api/routes/:lineRef/stops', async (req, res) => {
    if (!/^\d{1,9}$/.test(req.params.lineRef)) return res.status(400).json({ error: 'bad_line_ref' });
    const lineRef = Number(req.params.lineRef);
    try {
      const dates = [dayOffset(now(), 0), dayOffset(now(), 1)];
      const routeStops = await cache.get(`route-stops:${lineRef}:${dates[0]}`, 24 * HOUR, () => stride.routeStops(lineRef, dates));
      res.json({ stops: routeStops });
    } catch (err) {
      res.status(502).json({ error: 'upstream_failed', source: err.source ?? 'stride' });
    }
  });

  app.get('/api/stops/:code/board', async (req, res) => {
    const code = req.params.code;
    if (!/^\d{1,8}$/.test(code)) return res.status(400).json({ error: 'bad_stop_code' });
    const at = now();

    const [liveResult, scheduleResult] = await Promise.allSettled([
      cache.get(`live:${code}`, LIVE_TTL, () => fetchStopVisits(code, { fetch }), { failTtlMs: FAIL_TTL }),
      cache.get(`schedule:${code}`, SCHEDULE_TTL, () =>
        stride.scheduledArrivals(code, at.toISOString(), new Date(at.getTime() + SCHEDULE_WINDOW_MS).toISOString()), { failTtlMs: FAIL_TTL }),
    ]);

    const indexed = index.byCode(code);
    const liveOk = liveResult.status === 'fulfilled';
    const stop = indexed
      ? { code, name: indexed.name, lat: indexed.lat, lon: indexed.lon }
      : liveOk ? liveResult.value.stop : null;
    if (!stop) return res.status(404).json({ error: 'stop_not_found' });

    let vehicles = [];
    if (!liveOk && stop.lat !== null) {
      vehicles = await cache.get(`vehicles:${code}`, SCHEDULE_TTL, () => stride.recentVehicles(stop, at), { failTtlMs: FAIL_TTL }).catch(() => []);
    }

    res.json(buildBoard({
      stop,
      live: liveOk ? { available: true, visits: liveResult.value.visits } : { available: false, visits: [] },
      scheduled: scheduleResult.status === 'fulfilled' ? scheduleResult.value : { available: false, rows: [] },
      vehicles,
      now: at,
    }));
  });

  return app;
}
