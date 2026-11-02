// Saved stops live in localStorage: [{id, name, stopCode, lat, lon, lines}].
// Storage can be missing, full or blocked (private windows), so every access is guarded.
const KEY = 'busTimes.saved';
const empty = () => ({ version: 1, stops: [] });

// Anything that would make rendering or map focus throw is dropped on load.
const wellFormed = (s) => s && typeof s === 'object' && typeof s.name === 'string' && s.stopCode != null
  && Number.isFinite(s.lat) && Number.isFinite(s.lon) && Array.isArray(s.lines);

export function loadSaved(storage) {
  try {
    const data = JSON.parse(storage.getItem(KEY));
    if (data && data.version === 1 && Array.isArray(data.stops)) return { version: 1, stops: data.stops.filter(wellFormed) };
  } catch { /* fall through to empty */ }
  return empty();
}

function write(storage, data) {
  try { storage.setItem(KEY, JSON.stringify(data)); } catch { /* not persisted; app keeps working */ }
  return data;
}

export function saveStop(storage, entry) {
  const saved = { ...entry, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` };
  const data = loadSaved(storage);
  data.stops.push(saved);
  write(storage, data);
  return saved;
}

export function updateStop(storage, id, patch) {
  const data = loadSaved(storage);
  data.stops = data.stops.map((s) => (s.id === id ? { ...s, ...patch, id } : s));
  return write(storage, data);
}

export function removeStop(storage, id) {
  const data = loadSaved(storage);
  data.stops = data.stops.filter((s) => s.id !== id);
  return write(storage, data);
}

// The kids' lines for a stop: the union over every saved entry with that stop code.
export function linesForStop(saved, stopCode) {
  const lines = new Set();
  for (const s of saved.stops) if (String(s.stopCode) === String(stopCode)) for (const l of s.lines ?? []) lines.add(String(l));
  return lines;
}
