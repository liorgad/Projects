# Bus Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Hebrew, phone-first website: a map at the user's location, stops on it, search by line or stop, and a stop board with live ETAs (curlbus), scheduled trips (OpenBus Stride), and bus positions, refreshing every 20 s.

**Architecture:** One Node/Express server proxies and caches curlbus and Stride, normalises them into our own JSON, and serves a static vanilla-JS + Leaflet front end. No database. Stops list bundled in `data/stops.json` and refreshed daily in memory.

**Tech Stack:** Node 20+, Express 4, Vitest + supertest, Leaflet 1.9.4 (unpkg), OpenStreetMap tiles.

**Spec:** `docs/superpowers/specs/2026-11-02-bus-tracker-design.md`

Project root for all paths below: `AI-Claude/claudeCodeProjects/busTimes/`.

## Global Constraints

- curlbus: `GET https://curlbus.app/<stop_code>` with header `Accept: application/json`; no CORS → server only. Cache 15 s per stop.
- Stride base: `https://open-bus-stride-api.hasadna.org.il`; max `limit` 15000 per request; always send `recorded_at_time_to=<now>` on vehicle locations (bad 2038 rows exist).
- Every external call: 8 s timeout; failures become `{error, source}`, never a hang.
- Every time shown carries its origin: `source: "live" | "scheduled"`; live rows show "נראה לפני X שניות".
- Board refresh 20 s, only while a stop is open and `document.visibilityState === "visible"`.
- Stops drawn on the map from zoom 15 up.
- Saved stops in `localStorage["busTimes.saved"]` = `{version:1, stops:[{id,name,stopCode,lat,lon,lines:[...]}]}`; every access in try/catch.
- `SITE_PASSWORD` env set ⇒ Basic Auth on everything; unset ⇒ open. Listen `0.0.0.0:${PORT||3000}`.
- UI text Hebrew, `dir="rtl"`.

**Found while planning (2026-11-02):** Stride `gtfs_ride_stops` for *today* was empty; yesterday was populated. So the "scheduled" section is best-effort: if today's schedule isn't loaded, `scheduleAvailable:false` and the board says "הלו"ז של היום עדיין לא זמין". Route stops (line search) use the latest date that has data (today, else yesterday — same `line_ref`). curlbus `trip_id` and Stride `journey_ref` share the format `NNNN_DDMMYY` — use for dedupe.

## Review Focus

1. curlbus returns 200 with `visits[code] = []` (no buses) → board shows "אין כרגע אוטובוסים בדרך" not an error. (Task 3 test)
2. curlbus 500 / timeout → board still returns 200 with `liveAvailable:false` + scheduled rows + fallback vehicles. (Task 5 test)
3. Unknown stop code (curlbus 500 for bad code, e.g. 21022) and not in stops index → 404 `{error:"stop_not_found"}`. (Task 5 test)
4. Geolocation denied / insecure origin (phone over LAN http) → map centres on last saved stop, else Tel Aviv `[32.0853, 34.7818]` z13, with a short notice. (Task 7 manual check)
5. Corrupt/missing localStorage → saved list empty, app still works. (Task 8 test)

---

### Task 1: Scaffold, cache, stops index

**Files:**
- Create: `package.json`, `.gitignore`, `server/cache.js`, `server/stopsIndex.js`, `tests/cache.test.js`, `tests/stopsIndex.test.js`

**Interfaces:**
- Produces: `createCache({now = Date.now} = {}) → { get(key, ttlMs, loader: () => Promise<T>): Promise<T> }` — concurrent `get` for the same key shares one in-flight promise; rejected loads are not cached.
- Produces: `createStopsIndex(stops: Array<{id,code,name,city,lat,lon}>) → { inBbox({south,west,north,east}, limit=400), search(q, limit=20), byCode(code:number|string) }` — `search`: numeric q ⇒ code prefix match; else substring match on `name` or `city`.

- [ ] Step 1: tests — `cache`: loader called once for two concurrent gets; re-called after ttl (inject `now`); rejection then success re-calls loader. `stopsIndex`: bbox filter returns only inside points and respects limit; `search("4237")` finds code 4237; `search("דורי")` finds "יעקב דורי/דרך מנחם בגין"; `byCode("4237")` and `byCode(4237)` equal.
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: implement. `package.json`: `"type":"module"`, scripts `start: node server/index.js`, `test: vitest run`, `fetch-stops: node scripts/fetch-stops.js`; deps express; dev vitest, supertest.
- [ ] Step 4: `npm test` → PASS. Step 5: commit `feat: cache and stops index`.

### Task 2: Stride client

**Files:** Create `server/sources/http.js`, `server/sources/stride.js`, `tests/stride.test.js`, `tests/fixtures/stride-*.json` (trimmed real responses).

**Interfaces:**
- Produces: `fetchJson(url, {fetch, timeoutMs=8000, headers}) → Promise<any>` (throws `Error` with `.source`).
- Produces (all take `{fetch}` deps): `fetchAllStops(date) → Stop[]` (pages offset 0,15000,30000… until a short page); `searchRoutes(line, date) → [{id, lineRef, line, name, from, to, agency}]` (`from`/`to` split `route_long_name` on `<->`, strip trailing `-city-…`); `routeStops(lineRef, dates:[today, yesterday]) → [{code,name,lat,lon,seq}]` (first date with rides: one ride via `gtfs_rides/list?gtfs_route__line_refs=`, then `gtfs_ride_stops/list?gtfs_ride_ids=`, sorted by `stop_sequence`); `scheduledArrivals(stopId, fromIso, toIso) → {available:bool, rows:[{tripId, line, destination, timeIso, source:"scheduled"}]}`; `recentVehicles({lat,lon}, now) → [{line, lat, lon, seenIso}]` (bbox ±0.03°, last 15 min, newest per vehicle).

- [ ] Step 1: tests with an injected fake `fetch` returning fixtures: paging stops after 2 calls (15000 + 3); `searchRoutes` parses from/to; `routeStops` falls back to yesterday when today returns `[]`; `scheduledArrivals` with `[]` → `{available:false}`; vehicle URL contains `recorded_at_time_to=`.
- [ ] Steps 2–5: fail → implement → pass → commit `feat: stride client`.

### Task 3: curlbus client

**Files:** Create `server/sources/curlbus.js`, `tests/curlbus.test.js`, `tests/fixtures/curlbus-57373.json`, `tests/fixtures/curlbus-2800-empty.json`.

**Interfaces:**
- Produces: `fetchStopVisits(code, {fetch}) → {stop:{code,name,lat,lon}|null, visits:[{tripId, line, destination, etaIso, seenIso, vehicleRef, lat, lon, agency, source:"live"}]}`. `destination` = `static_info.route.destination.name.HE`; lat/lon parsed to numbers; times converted to ISO (`"2026-11-02 20:43:00+02:00"` → `"2026-11-02T20:43:00+02:00"`).

- [ ] Step 1: tests: fixture 57373 → 2 visits, first `{line:"2", tripId:"43238781_021126", destination:"סחנין עיריה"}`; empty fixture → `visits:[]`, stop name "הרוזמרין"; request has `Accept: application/json`.
- [ ] Steps 2–5 → commit `feat: curlbus client`.

### Task 4: Board builder (merge live + scheduled)

**Files:** Create `server/board.js`, `tests/board.test.js`.

**Interfaces:**
- Produces: `buildBoard({stop, live:{available, visits}, scheduled:{available, rows}, vehicles, now}) → {stop, liveAvailable, scheduleAvailable, live:[...+ minutes, seenSecondsAgo], scheduled:[...+ minutes], vehicles, generatedAt}`; `isSameTrip(liveVisit, scheduledRow) → boolean`.
- Rules: live sorted by eta; scheduled drops rows matched by `isSameTrip` against any live visit and rows already in the past; `minutes = max(0, round((t-now)/60000))`; `vehicles` = live positions when live available, else the fallback list.
- `isSameTrip`: equal `tripId` ⇒ true; else same `line` and |eta − time| ≤ 10 min. **(Written by the user — learning-mode contribution.)**

- [ ] Step 1: tests: tripId match removed; same line within 10 min removed; same line 25 min apart kept; different line kept; past scheduled dropped; `liveAvailable:false` ⇒ `live:[]` and vehicles = fallback.
- [ ] Steps 2–5 → commit `feat: board builder`.

### Task 5: HTTP API + auth + server entry

**Files:** Create `server/app.js`, `server/auth.js`, `server/index.js`, `scripts/fetch-stops.js`, `data/stops.json` (generated), `tests/api.test.js`.

**Interfaces:**
- Produces: `createApp({fetch, now, stops, password}) → express app`. Routes:
  - `GET /api/stops?bbox=s,w,n,e` → `{stops:[...]}` (400 on bad bbox)
  - `GET /api/stops/search?q=` → `{stops:[...]}`
  - `GET /api/routes?line=` → `{routes:[...]}` (cache 1 h)
  - `GET /api/routes/:lineRef/stops` → `{stops:[...]}` (cache 24 h)
  - `GET /api/stops/:code/board` → `buildBoard(...)` output. curlbus (cache 15 s) and Stride schedule (cache 60 s, window now→+60 min) in parallel via `Promise.allSettled`; vehicles fallback only when live failed. 404 `{error:"stop_not_found"}` when code not in index and curlbus gives no stop.
  - static `public/`.
- `basicAuth(password)` middleware: no-op if falsy; else 401 with `WWW-Authenticate: Basic realm="bus"` unless password matches (any username).
- `index.js`: load `data/stops.json`, start, then refresh stops from Stride in background every 24 h; print LAN URLs from `os.networkInterfaces()`.

- [ ] Step 1: supertest tests with fake fetch: board 200 with live+scheduled; curlbus 500 ⇒ 200 `liveAvailable:false`; unknown code ⇒ 404; bad bbox ⇒ 400; password set ⇒ 401 without header, 200 with.
- [ ] Steps 2–4; run `npm run fetch-stops` to produce `data/stops.json` (~30k rows; compact fields only). Step 5: commit `feat: http api`.

### Task 6–8: Front end

**Files:** Create `public/index.html`, `public/style.css`, `public/js/api.js`, `public/js/map.js`, `public/js/board.js`, `public/js/search.js`, `public/js/saved.js`, `public/js/main.js`, `tests/saved.test.js`.

**Task 6 – map:** `initMap(el) → map`; geolocate (fallbacks per Review Focus 4); on `moveend` at zoom ≥ 15 fetch `/api/stops?bbox` and draw circle markers (reuse a layer group); click ⇒ `openStop(code)`. "My location" button.

**Task 7 – board + refresh:** bottom sheet panel. `renderBoard(board, {kidLines})`: kid lines first and highlighted; sections "בדרך — חי" and "לפי לו"ז"; notices for `liveAvailable:false` ("אין כרגע נתון חי — זמנים לפי לו"ז") and `scheduleAvailable:false`; empty live ⇒ "אין כרגע אוטובוסים בדרך". Bus markers from `board.vehicles`; row click pans to bus. `startPolling(code)` every 20 s, paused when hidden, stopped on close; error ⇒ keep last data + "לא הצלחנו לרענן".

**Task 8 – search + saved:** search box: digits ⇒ both `/api/routes?line=` and `/api/stops/search`; pick route ⇒ polyline + numbered stop markers, fit bounds; pick stop ⇒ `openStop`. `saved.js`: `loadSaved(storage) → {version:1, stops:[]}` (tolerates throw/garbage), `saveStop(storage, entry)`, `removeStop(storage, id)`, `updateStop(storage, id, patch)`. Saved chips row on top; "☆ שמור" in board opens a form (name + lines, comma-separated, prefilled from lines on the board).
- Test (`saved.test.js`, plain object storage): garbage JSON ⇒ empty; storage throwing ⇒ empty, no throw; save/update/remove round-trip.

Each: manual check in browser at `http://localhost:3000` + `npm test` → commit.

### Task 9: Deployment + docs

**Files:** Create `Dockerfile` (node:20-alpine, `npm ci --omit=dev`, copy `data/`, `CMD ["node","server/index.js"]`), `.dockerignore`, `README.md` (Hebrew: run at home, phone on LAN + geolocation caveat, Render steps, `SITE_PASSWORD`, cold start 30–60 s, data sources & limits).

- [ ] Verify: `npm test` all green; `npm start` and open a real stop board in the browser; commit `docs: readme and dockerfile`.
