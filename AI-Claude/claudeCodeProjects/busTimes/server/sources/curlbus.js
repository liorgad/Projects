import { fetchJson } from './http.js';

const toIso = (s) => (s ? s.replace(' ', 'T') : null);
const toNumber = (v) => (v === null || v === undefined ? null : Number(v));

// curlbus wraps the Ministry of Transport SIRI feed. A visit whose bus has not
// started its trip has `location: null` and a stale `timestamp`, so lat/lon are
// null here and callers must not present such a row as "seen just now".
export async function fetchStopVisits(code, { fetch = globalThis.fetch } = {}) {
  const data = await fetchJson(`https://curlbus.app/${code}`, {
    fetch, headers: { Accept: 'application/json' }, source: 'curlbus',
  });

  const info = data.stop_info;
  const stop = info
    ? { code: String(code), name: info.name?.HE ?? info.name?.EN ?? '', lat: info.location?.lat ?? null, lon: info.location?.lon ?? null }
    : null;

  const visits = (data.visits?.[code] ?? []).map((v) => ({
    tripId: v.trip_id,
    line: v.line_name,
    destination: v.static_info?.route?.destination?.name?.HE ?? '',
    etaIso: toIso(v.eta),
    seenIso: toIso(v.timestamp),
    vehicleRef: v.vehicle_ref,
    lat: toNumber(v.location?.lat),
    lon: toNumber(v.location?.lon),
    agency: v.static_info?.agency?.name?.HE ?? '',
    source: 'live',
  }));

  return { stop, visits };
}
