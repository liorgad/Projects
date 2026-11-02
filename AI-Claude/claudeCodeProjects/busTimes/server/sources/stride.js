import { fetchJson } from './http.js';

const BASE = 'https://open-bus-stride-api.hasadna.org.il';
const PAGE = 15000; // Stride rejects anything larger
const BBOX_PAD = 0.03; // degrees, roughly 3 km
const VEHICLE_WINDOW_MS = 15 * 60 * 1000;

// "מוצא-עיר<->יעד-עיר-1#" → { from, to }. Names are "stop-city" on the left and
// "stop-city-directionAlt" on the right; the trailing parts are noise for display.
export function splitRouteName(longName = '') {
  const [left, right] = longName.split('<->');
  if (right === undefined) return { from: longName, to: '' };
  return {
    from: left.replace(/-[^-]+$/, ''),
    to: right.replace(/-[^-]+-[^-]+$/, ''),
  };
}

export function createStride({ fetch = globalThis.fetch } = {}) {
  const get = (path, params) => {
    const qs = new URLSearchParams(params).toString();
    return fetchJson(`${BASE}${path}?${qs}`, { fetch, source: 'stride' });
  };

  async function fetchAllStops(date) {
    const stops = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = await get('/gtfs_stops/list', { date_from: date, date_to: date, limit: PAGE, offset });
      for (const s of page) stops.push({ id: s.id, code: s.code, name: s.name, city: s.city ?? '', lat: s.lat, lon: s.lon });
      if (page.length < PAGE) return stops;
    }
  }

  async function searchRoutes(line, date) {
    const rows = await get('/gtfs_routes/list', { date_from: date, date_to: date, route_short_name: line, limit: 100 });
    return rows.map((r) => ({
      id: r.id,
      lineRef: r.line_ref,
      line: r.route_short_name,
      name: r.route_long_name,
      ...splitRouteName(r.route_long_name),
      agency: r.agency_name,
    }));
  }

  // Today's rides can exist before their stop times are loaded, so an empty
  // stop list moves on to the next date instead of ending the search.
  async function routeStops(lineRef, dates) {
    for (const d of dates) {
      const rides = await get('/gtfs_rides/list', {
        gtfs_route__date_from: d, gtfs_route__date_to: d, gtfs_route__line_refs: lineRef, limit: 1,
      });
      if (!rides.length) continue;
      const rows = await get('/gtfs_ride_stops/list', { gtfs_ride_ids: rides[0].id, limit: 500 });
      if (!rows.length) continue;
      return rows
        .map((r) => ({ code: r.gtfs_stop__code, name: r.gtfs_stop__name, lat: r.gtfs_stop__lat, lon: r.gtfs_stop__lon, seq: r.stop_sequence }))
        .sort((a, b) => a.seq - b.seq);
    }
    return [];
  }

  // Keyed by stop *code* (stable) rather than gtfs stop id (a new id every day).
  async function scheduledArrivals(stopCode, fromIso, toIso) {
    const date = fromIso.slice(0, 10);
    const rows = await get('/gtfs_ride_stops/list', {
      gtfs_stop__code: stopCode, gtfs_stop__date_from: date, gtfs_stop__date_to: date,
      arrival_time_from: fromIso, arrival_time_to: toIso, order_by: 'arrival_time asc', limit: 200,
    });
    return {
      available: true, // Stride answered; an empty list means no trips in the window
      rows: rows.map((r) => ({
        tripId: r.gtfs_ride__journey_ref,
        line: r.gtfs_route__route_short_name,
        destination: splitRouteName(r.gtfs_route__route_long_name).to,
        timeIso: r.arrival_time,
        source: 'scheduled',
      })),
    };
  }

  // Fallback layer only: Stride positions lag by several minutes. `recorded_at_time_to`
  // is mandatory because the table holds rows stamped in 2038.
  async function recentVehicles({ lat, lon }, now = new Date()) {
    const rows = await get('/siri_vehicle_locations/list', {
      lat__greater_or_equal: lat - BBOX_PAD, lat__lower_or_equal: lat + BBOX_PAD,
      lon__greater_or_equal: lon - BBOX_PAD, lon__lower_or_equal: lon + BBOX_PAD,
      recorded_at_time_from: new Date(now.getTime() - VEHICLE_WINDOW_MS).toISOString(),
      recorded_at_time_to: now.toISOString(),
      order_by: 'recorded_at_time desc', limit: 500,
    });
    const seen = new Map();
    for (const r of rows) {
      if (!seen.has(r.siri_ride__vehicle_ref)) {
        seen.set(r.siri_ride__vehicle_ref, {
          vehicleRef: r.siri_ride__vehicle_ref, lineRef: r.siri_route__line_ref,
          lat: r.lat, lon: r.lon, seenIso: r.recorded_at_time,
        });
      }
    }
    return [...seen.values()];
  }

  return { fetchAllStops, searchRoutes, routeStops, scheduledArrivals, recentVehicles };
}
