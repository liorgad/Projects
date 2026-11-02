// Thin client for our own server. Errors carry the server's `error` code so the UI can word them.
async function getJson(url) {
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw Object.assign(new Error('network'), { code: 'network' });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? 'error'), { code: body.error ?? 'error', status: res.status });
  return body;
}

export const stopsInBounds = (b) =>
  getJson(`/api/stops?bbox=${[b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].join(',')}`).then((r) => r.stops);
export const searchStops = (q) => getJson(`/api/stops/search?q=${encodeURIComponent(q)}`).then((r) => r.stops);
export const searchRoutes = (line) => getJson(`/api/routes?line=${encodeURIComponent(line)}`).then((r) => r.routes);
export const routeStops = (lineRef) => getJson(`/api/routes/${lineRef}/stops`).then((r) => r.stops);
export const getBoard = (code) => getJson(`/api/stops/${code}/board`);
