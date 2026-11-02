// Read-only lookups over the ~30k stops list. A linear scan is fast enough at this size.
// The feed has stops with no city and repeated codes, so both are normalised here:
// a missing city becomes '' and the first stop wins for a repeated code.
export function createStopsIndex(rawStops) {
  const byCodeMap = new Map();
  for (const s of rawStops) {
    const key = String(s.code);
    if (!byCodeMap.has(key)) byCodeMap.set(key, { ...s, name: s.name ?? '', city: s.city ?? '' });
  }
  const stops = [...byCodeMap.values()];

  function inBbox({ south, west, north, east }, limit = 400) {
    const out = [];
    for (const s of stops) {
      if (s.lat >= south && s.lat <= north && s.lon >= west && s.lon <= east) {
        out.push(s);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  function search(q, limit = 20) {
    const query = String(q ?? '').trim();
    if (!query) return [];
    const numeric = /^\d+$/.test(query);
    const out = [];
    for (const s of stops) {
      const match = numeric
        ? String(s.code).startsWith(query)
        : s.name.includes(query) || s.city.includes(query);
      if (match) {
        out.push(s);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  const byCode = (code) => byCodeMap.get(String(code));

  return { inBbox, search, byCode };
}
